"""Factual agent replies — plan, execute, status. No hallucinated progress."""

from __future__ import annotations

import json
import re

from sqlalchemy.orm import Session

from app.models import AgentJob, Draft, Organization
from app.services.org_config import OrgConfig
from app.services.work_queue import POST_INTENT, _latest_social_draft, active_jobs

STATUS_QUERY = re.compile(
    r"\b(update|status|progress|what happened|where is|didn.t receive|did not receive|"
    r"still waiting|no draft|not received|what.s going on|any update|haven.t received)\b",
    re.I,
)
RETRY_POST = re.compile(
    r"\b(didn.t receive|did not receive|no draft|still waiting|not received|where is my|"
    r"haven.t received|didn.t get)\b",
    re.I,
)
FEEDBACK_QUERY = re.compile(
    r"\b(feedback|why didn.t|didn.t send|any review|your review|send feedback|where is.*review)\b|"
    r"\bmaya.{0,40}\b(review|feedback)\b|\b(review|feedback).{0,40}\bmaya\b",
    re.I,
)
QUESTION_TO_FOUNDER = re.compile(r"\b(need|require|missing|brand logo|color|asset|approve|confirm|clarify)\b", re.I)


def _recent_social_job(db: Session, org_id: str) -> AgentJob | None:
    return (
        db.query(AgentJob)
        .filter(AgentJob.org_id == org_id, AgentJob.job_type == "social_post")
        .order_by(AgentJob.created_at.desc())
        .first()
    )


def _job_status_line(job: AgentJob | None) -> str:
    if not job:
        return "No post job on record."
    st = job.status
    if st == "queued":
        return "Post job is queued — starting shortly."
    if st == "running":
        return "I'm actively working on the post right now."
    if st == "waiting":
        return "Waiting on a dependency before I can finish."
    if st == "done":
        return f"Post job completed{f' — {job.result[:120]}' if job.result else ''}."
    if st == "failed":
        return f"Last post job failed: {(job.error or 'unknown error')[:200]}"
    return f"Job status: {st}"


def _draft_status_line(draft: Draft | None) -> str:
    if not draft:
        return "No social post draft saved yet in Drafts."
    preview = (draft.body or "")[:400]
    if len(draft.body or "") > 400:
        preview += "…"
    return f"Draft #{draft.id} ({draft.title}) — status: {draft.status}\n\n{preview}"


def _maya_feedback_from_job(job: AgentJob | None) -> str | None:
    if not job:
        return None
    try:
        meta = json.loads(job.meta_json or "{}")
    except json.JSONDecodeError:
        return None
    return meta.get("maya_feedback")


def try_riya_reply(
    db: Session,
    org: Organization,
    cfg: OrgConfig,
    user_name: str,
    user_text: str,
    thread: str,
    *,
    background_tasks=None,
    tokens: list[str] | None = None,
) -> str | None:
    """Factual Riya replies only — never claim work that isn't in DB."""
    draft = _latest_social_draft(db, org.id)
    job = _recent_social_job(db, org.id)
    active = [j for j in active_jobs(db, org.id) if j.assignee_id == "riya"]

    if RETRY_POST.search(user_text) or (STATUS_QUERY.search(user_text) and not draft and not active):
        if not draft and not active and background_tasks:
            from app.services.work_queue import _run_job_safe, enqueue_job, job_ack

            meta = {
                "collaborators": tokens or [],
                "platform": "LinkedIn",
                "wants_tara_guidance": True,
                "notify_manager": True,
            }
            new_job = enqueue_job(
                db,
                org.id,
                job_type="social_post",
                assignee_id="riya",
                created_by=user_name,
                request_text=thread[-2000:] if thread else user_text,
                meta=meta,
            )
            background_tasks.add_task(_run_job_safe, new_job.id)
            return job_ack(new_job, org)

    if STATUS_QUERY.search(user_text) or RETRY_POST.search(user_text):
        lines = [
            f"Hi {user_name} — here's the factual status:",
            "",
            _job_status_line(job if job and job.status != "done" else (active[0] if active else job)),
            "",
            _draft_status_line(draft),
        ]
        if draft:
            lines.append(f"\nReview it in Drafts → draft #{draft.id}.")
        elif active:
            lines.append("\nI'm still working — you'll get a message here when the draft is saved.")
        else:
            lines.append("\nSay @Riya create the launch post again and I'll start immediately.")
        return "\n".join(lines)

    if POST_INTENT.search(user_text) and background_tasks:
        return None

    if QUESTION_TO_FOUNDER.search(user_text):
        return (
            f"{user_name}, before I finalize the post I need your brand assets "
            "(logo, hex colors, tone). Reply here or upload in Founder's Office."
        )

    return None


def try_maya_reply(
    db: Session,
    org: Organization,
    user_name: str,
    user_text: str,
) -> str | None:
    """Maya only reports real review state — no fake promises."""
    if POST_INTENT.search(user_text):
        return None
    if not FEEDBACK_QUERY.search(user_text):
        return None

    draft = _latest_social_draft(db, org.id)
    job = _recent_social_job(db, org.id)
    feedback = _maya_feedback_from_job(job)

    if not draft:
        active_riya = any(
            j.assignee_id == "riya" and j.status in ("queued", "running")
            for j in active_jobs(db, org.id)
        )
        if active_riya:
            return (
                f"{user_name}, Riya is still drafting the post. "
                "I'll post my feedback in this channel automatically as soon as the draft is ready."
            )
        return f"{user_name}, there's no post draft to review yet. Once Riya finishes, I'll post feedback here."

    if feedback:
        return (
            f"{user_name}, I reviewed Riya's draft #{draft.id}:\n\n{feedback}\n\n"
            f"Review in Drafts or tell @Kabir to send the post to your email."
        )

    return (
        f"{user_name}, draft #{draft.id} exists but my review hasn't been posted yet. "
        "I'll follow up shortly."
    )


def try_kabir_status(db: Session, org: Organization, user_name: str, user_text: str) -> str | None:
    if not STATUS_QUERY.search(user_text):
        return None
    if "kabir" not in user_text.lower() and "email" not in user_text.lower() and "send" not in user_text.lower():
        return None

    waiting = (
        db.query(AgentJob)
        .filter(
            AgentJob.org_id == org.id,
            AgentJob.job_type == "send_post_email",
            AgentJob.status.in_(("queued", "waiting", "running")),
        )
        .first()
    )
    draft = _latest_social_draft(db, org.id)
    if waiting:
        to = json.loads(waiting.meta_json or "{}").get("to", "?")
        return f"Kabir: queued to email the post to {to} once Riya's draft is ready. No email sent yet."
    if draft:
        return f"Kabir: Riya's draft #{draft.id} is ready. Say '@Kabir send the post to email@…' to deliver it."
    return "Kabir: no post email queued. I'll only send after a draft exists."
