import re
from pathlib import Path

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.database import get_db
from app.deps import get_org_context, require_onboarding_done
from app.models import CompanyDocument, uid
from app.services.documents import extract_text, make_excerpt, org_upload_dir
from app.services.llm import complete
from app.services.org_config import OrgConfig
from app.services.tools import log_activity

router = APIRouter(prefix="/workspace/founders", tags=["founders"])

MAX_BYTES = 15 * 1024 * 1024


def _cfg(db: Session, org) -> OrgConfig:
    return OrgConfig(db, org)


@router.get("/documents")
def list_documents(ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    _, org, _ = ctx
    require_onboarding_done(org)
    rows = (
        db.query(CompanyDocument)
        .filter(CompanyDocument.org_id == org.id)
        .order_by(CompanyDocument.created_at.desc())
        .all()
    )
    return {
        "items": [
            {
                "id": d.id,
                "filename": d.filename,
                "mimeType": d.mime_type,
                "size": d.size,
                "excerpt": d.excerpt,
                "createdAt": d.created_at.isoformat(),
            }
            for d in rows
        ],
        "count": len(rows),
    }


@router.post("/documents/upload")
async def upload_document(
    ctx=Depends(get_org_context),
    db: Session = Depends(get_db),
    file: UploadFile = File(...),
):
    _, org, _ = ctx
    require_onboarding_done(org)
    if not file.filename:
        raise HTTPException(400, "Filename required.")
    data = await file.read()
    if len(data) > MAX_BYTES:
        raise HTTPException(400, "File too large (max 15 MB).")
    doc_id = uid()
    safe_name = re.sub(r"[^\w.\- ]", "_", file.filename)[:200]
    dest_dir = org_upload_dir(org.id)
    dest = dest_dir / f"{doc_id}_{safe_name}"
    dest.write_bytes(data)
    text = extract_text(safe_name, data)
    doc = CompanyDocument(
        id=doc_id,
        org_id=org.id,
        filename=safe_name,
        mime_type=file.content_type or "application/octet-stream",
        size=len(data),
        storage_path=str(dest),
        excerpt=make_excerpt(text or safe_name),
        full_text=text[:50000],
    )
    db.add(doc)
    db.commit()
    log_activity(db, org.id, "document", "You", f"Uploaded {safe_name}", "Founder's Office")
    return {"id": doc.id, "filename": doc.filename, "excerpt": doc.excerpt}


@router.get("/documents/{doc_id}")
def get_document(doc_id: str, ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    _, org, _ = ctx
    doc = db.query(CompanyDocument).filter(CompanyDocument.id == doc_id, CompanyDocument.org_id == org.id).first()
    if not doc:
        raise HTTPException(404, "Document not found.")
    return {
        "id": doc.id,
        "filename": doc.filename,
        "mimeType": doc.mime_type,
        "size": doc.size,
        "excerpt": doc.excerpt,
        "preview": doc.full_text[:12000] if doc.full_text else doc.excerpt,
        "createdAt": doc.created_at.isoformat(),
    }


@router.get("/documents/{doc_id}/download")
def download_document(doc_id: str, ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    _, org, _ = ctx
    doc = db.query(CompanyDocument).filter(CompanyDocument.id == doc_id, CompanyDocument.org_id == org.id).first()
    if not doc or not Path(doc.storage_path).exists():
        raise HTTPException(404, "Document not found.")
    return FileResponse(doc.storage_path, filename=doc.filename, media_type=doc.mime_type)


@router.delete("/documents/{doc_id}")
def delete_document(doc_id: str, ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    _, org, _ = ctx
    doc = db.query(CompanyDocument).filter(CompanyDocument.id == doc_id, CompanyDocument.org_id == org.id).first()
    if not doc:
        raise HTTPException(404, "Document not found.")
    try:
        Path(doc.storage_path).unlink(missing_ok=True)
    except OSError:
        pass
    db.delete(doc)
    db.commit()
    return {"ok": True}


class SearchIn(BaseModel):
    query: str


@router.post("/search")
def search_documents(body: SearchIn, ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    _, org, _ = ctx
    require_onboarding_done(org)
    cfg = _cfg(db, org)
    q = body.query.strip().lower()
    if not q:
        raise HTTPException(400, "Query is empty.")

    docs = db.query(CompanyDocument).filter(CompanyDocument.org_id == org.id).all()
    scored = []
    for d in docs:
        hay = f"{d.filename} {d.excerpt} {d.full_text}".lower()
        score = sum(1 for word in q.split() if word in hay)
        if score or q in hay:
            scored.append((score, d))
    scored.sort(key=lambda x: (-x[0], x[1].created_at), reverse=True)
    top = [d for _, d in scored[:8]]

    if not top:
        return {"answer": "No matching files in Founder's Office. Upload company documents first.", "matches": []}

    catalog = "\n\n".join(
        f"FILE_ID={d.id}\nNAME={d.filename}\nEXCERPT={d.excerpt}\nCONTENT={d.full_text[:3000]}"
        for d in top
    )

    answer = ""
    if cfg.ai_ready():
        try:
            from app.models import OrgAIEmployee

            mgr = (
                db.query(OrgAIEmployee)
                .filter(OrgAIEmployee.org_id == org.id, OrgAIEmployee.is_manager == True, OrgAIEmployee.enabled == True)  # noqa: E712
                .first()
            )
            provider = mgr.provider if mgr else "openai"
            model = cfg.model_for_employee(mgr) if mgr else cfg.model_for(provider)
            system = (
                f"You are the Founder's Office assistant for {org.name}. "
                "The founder asks about company files. Answer using ONLY the file catalog below. "
                "Cite exact FILE_ID and filename. If unsure, say so. Be concise."
            )
            user = f"Question: {body.query}\n\nFile catalog:\n{catalog}"
            answer, _ = complete(cfg, provider, system, user, temperature=0.2, model=model)
        except RuntimeError:
            answer = ""
    if not answer:
        answer = f"Found {len(top)} relevant file(s): " + ", ".join(d.filename for d in top)

    return {
        "answer": answer,
        "matches": [
            {"id": d.id, "filename": d.filename, "excerpt": d.excerpt, "score": s}
            for s, d in scored[:8]
        ],
    }
