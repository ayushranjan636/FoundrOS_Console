from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from app.config import settings
from app.database import SessionLocal, init_db
from app.migrate import run_migrations
from app.routers import auth, automation, community, founders, hooks, integrations, orgs, workspace
from app.routers.integrations import google_public, oauth_public
from app.services.scheduler import start_scheduler, stop_scheduler
from app.seed import seed_templates


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    run_migrations()
    db = SessionLocal()
    try:
        seed_templates(db)
    finally:
        db.close()
    Path(settings.generated_dir).mkdir(parents=True, exist_ok=True)
    Path(settings.uploads_dir).mkdir(parents=True, exist_ok=True)
    start_scheduler()
    yield
    stop_scheduler()


app = FastAPI(title="FoundrOS API", version="2.0.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router, prefix="/api/v1")
app.include_router(orgs.router, prefix="/api/v1")
app.include_router(workspace.router, prefix="/api/v1")
app.include_router(founders.router, prefix="/api/v1")
app.include_router(automation.router, prefix="/api/v1")
app.include_router(community.router, prefix="/api/v1")
app.include_router(integrations.router, prefix="/api/v1")
app.include_router(oauth_public, prefix="/api/v1")
app.include_router(google_public, prefix="/api/v1")
app.include_router(hooks.router, prefix="/api/v1")

gen_path = Path(settings.generated_dir)
if gen_path.exists():
    app.mount("/generated", StaticFiles(directory=str(gen_path)), name="generated")


@app.get("/api/v1/health")
def health():
    return {"ok": True, "mode": "local"}
