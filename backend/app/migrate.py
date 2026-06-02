"""Lightweight SQLite migrations for local dev."""

from sqlalchemy import inspect, text

from app.database import engine
from app.models import ChatMessage, CompanyDocument, ChatAttachment, CommunityMessage, MeetingSession, Notification, OrgIntegration, OrgWebhook, ProactiveInsight


def _columns(table: str) -> set[str]:
    insp = inspect(engine)
    if table not in insp.get_table_names():
        return set()
    return {c["name"] for c in insp.get_columns(table)}


def run_migrations():
    insp = inspect(engine)
    if "chat_messages" not in insp.get_table_names():
        ChatMessage.__table__.create(engine)
    if "company_documents" not in insp.get_table_names():
        CompanyDocument.__table__.create(engine)
    for table, model in [
        ("meeting_sessions", MeetingSession),
        ("notifications", Notification),
        ("org_integrations", OrgIntegration),
        ("proactive_insights", ProactiveInsight),
        ("chat_attachments", ChatAttachment),
        ("org_webhooks", OrgWebhook),
        ("community_messages", CommunityMessage),
    ]:
        if table not in insp.get_table_names():
            model.__table__.create(engine)

    org_cols = _columns("organizations")
    with engine.begin() as conn:
        if "company_context" not in org_cols:
            conn.execute(text("ALTER TABLE organizations ADD COLUMN company_context TEXT"))
        if "company_trained_at" not in org_cols:
            conn.execute(text("ALTER TABLE organizations ADD COLUMN company_trained_at DATETIME"))
        if "standup_time" not in org_cols:
            conn.execute(text("ALTER TABLE organizations ADD COLUMN standup_time VARCHAR(8) DEFAULT '20:00'"))
        if "standup_enabled" not in org_cols:
            conn.execute(text("ALTER TABLE organizations ADD COLUMN standup_enabled BOOLEAN DEFAULT 1"))
        if "autopilot_standup" not in org_cols:
            conn.execute(text("ALTER TABLE organizations ADD COLUMN autopilot_standup BOOLEAN DEFAULT 1"))
        if "proactive_ideas_enabled" not in org_cols:
            conn.execute(text("ALTER TABLE organizations ADD COLUMN proactive_ideas_enabled BOOLEAN DEFAULT 1"))

    ml_cols = _columns("meeting_lines")
    with engine.begin() as conn:
        if "meeting_id" not in ml_cols:
            conn.execute(text("ALTER TABLE meeting_lines ADD COLUMN meeting_id VARCHAR(32)"))

    cm_cols = _columns("chat_messages")
    with engine.begin() as conn:
        if "attachments_json" not in cm_cols:
            conn.execute(text("ALTER TABLE chat_messages ADD COLUMN attachments_json TEXT"))

    user_cols = _columns("users")
    with engine.begin() as conn:
        if "google_id" not in user_cols:
            conn.execute(text("ALTER TABLE users ADD COLUMN google_id VARCHAR(64)"))
            conn.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS ix_users_google_id ON users (google_id)"))

    cols = _columns("org_ai_employees")
    with engine.begin() as conn:
        if "llm_model" not in cols:
            conn.execute(text("ALTER TABLE org_ai_employees ADD COLUMN llm_model VARCHAR(128)"))
        org_cols = _columns("organizations")
        if "budget_inr" not in org_cols:
            conn.execute(text("ALTER TABLE organizations ADD COLUMN budget_inr FLOAT DEFAULT 0"))
        task_cols = _columns("tasks")
        if "due_at" not in task_cols:
            conn.execute(text("ALTER TABLE tasks ADD COLUMN due_at DATETIME"))
