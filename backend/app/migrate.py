"""Lightweight SQLite migrations for local dev."""

from sqlalchemy import inspect, text

from app.database import engine
from app.models import ChatMessage, CompanyDocument, ChatAttachment, CommunityMessage, DirectMessage, KnowledgeEntry, MeetingSession, Notification, OrgIntegration, OrgInvite, OrgWebhook, ProactiveInsight, AgentJob
from app.plugins.external_meeting.models import ExternalMeetingSession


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
        ("direct_messages", DirectMessage),
        ("agent_jobs", AgentJob),
        ("org_invites", OrgInvite),
        ("knowledge_entries", KnowledgeEntry),
        ("external_meeting_sessions", ExternalMeetingSession),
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
        if "tagline" not in org_cols:
            conn.execute(text("ALTER TABLE organizations ADD COLUMN tagline VARCHAR(512)"))
        if "short_pitch" not in org_cols:
            conn.execute(text("ALTER TABLE organizations ADD COLUMN short_pitch TEXT"))
        if "one_liner" not in org_cols:
            conn.execute(text("ALTER TABLE organizations ADD COLUMN one_liner VARCHAR(512)"))

    ml_cols = _columns("meeting_lines")
    with engine.begin() as conn:
        if "meeting_id" not in ml_cols:
            conn.execute(text("ALTER TABLE meeting_lines ADD COLUMN meeting_id VARCHAR(32)"))

    ext_cols = _columns("external_meeting_sessions")
    with engine.begin() as conn:
        if "external_meeting_sessions" in insp.get_table_names():
            if "bot_status" not in ext_cols:
                conn.execute(text("ALTER TABLE external_meeting_sessions ADD COLUMN bot_status VARCHAR(32) DEFAULT 'pending'"))
            if "bot_error" not in ext_cols:
                conn.execute(text("ALTER TABLE external_meeting_sessions ADD COLUMN bot_error TEXT"))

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
        task_cols = _columns("tasks")
        if "created_by" not in task_cols:
            conn.execute(text("ALTER TABLE tasks ADD COLUMN created_by VARCHAR(128)"))
        if "done_by" not in task_cols:
            conn.execute(text("ALTER TABLE tasks ADD COLUMN done_by VARCHAR(128)"))
        # Remove auto-generated chatter tasks (keep outreach/email/manual going forward)
        conn.execute(text("DELETE FROM tasks WHERE kpi_tag IS NULL OR kpi_tag = ''"))

    notif_cols = _columns("notifications")
    with engine.begin() as conn:
        if "user_id" not in notif_cols:
            conn.execute(text("ALTER TABLE notifications ADD COLUMN user_id VARCHAR(32)"))

    with engine.begin() as conn:
        conn.execute(
            text(
                "UPDATE org_providers SET model = 'bulbul:v2' "
                "WHERE provider = 'sarvam' AND type = 'tts' AND (model IS NULL OR model = 'bulbul:v3')"
            )
        )
        kabir_tools = '["school_outreach", "send_email", "draft_email"]'
        conn.execute(
            text("UPDATE employee_templates SET tools_json = :tools WHERE template_id = 'kabir'"),
            {"tools": kabir_tools},
        )
        conn.execute(
            text("UPDATE org_ai_employees SET tools_json = :tools WHERE template_id = 'kabir'"),
            {"tools": kabir_tools},
        )
        conn.execute(
            text("UPDATE org_providers SET model = 'gpt-4o' WHERE provider = 'openai' AND model = 'gpt-4o-mini'")
        )
        conn.execute(
            text(
                "UPDATE org_ai_employees SET llm_model = 'gpt-4o' "
                "WHERE provider = 'openai' AND llm_model = 'gpt-4o-mini'"
            )
        )
        conn.execute(
            text(
                "UPDATE org_ai_employees SET provider = 'openai', llm_model = 'gpt-4o' "
                "WHERE provider IN ('anthropic', 'gemini')"
            )
        )
        conn.execute(
            text(
                "UPDATE org_integrations SET status = 'disconnected', config_json = NULL "
                "WHERE provider IN ('zoho_mail', 'zoho_crm') AND config_json LIKE '%\"access_token\": null%'"
            )
        )
        conn.execute(
            text(
                "UPDATE org_ai_employees SET system_prompt = REPLACE(system_prompt, "
                "'Always respond in fully Hindi', 'Always respond in clear, professional English')"
            )
        )
        veer_tools = '["create_leads_sheet", "draft_email"]'
        tara_tools = '["create_marketing_doc", "draft_marketing_plan"]'
        riya_tools = '["draft_social_post", "request_brand_assets"]'
        for tpl, tools in (("veer", veer_tools), ("tara", tara_tools), ("riya", riya_tools)):
            conn.execute(
                text("UPDATE employee_templates SET tools_json = :tools WHERE template_id = :tpl"),
                {"tools": tools, "tpl": tpl},
            )
            conn.execute(
                text("UPDATE org_ai_employees SET tools_json = :tools WHERE template_id = :tpl"),
                {"tools": tools, "tpl": tpl},
            )
        conn.execute(
            text(
                "UPDATE employee_templates SET system_prompt = REPLACE(system_prompt, "
                "'Always respond in fully Hindi', 'Always respond in clear, professional English')"
            )
        )

    _migrate_legacy_org_codes()
    _purge_ollama_providers()


def _purge_ollama_providers():
    """Remove legacy local Ollama provider rows; reassign agents to OpenAI."""
    with engine.begin() as conn:
        conn.execute(
            text(
                "UPDATE org_ai_employees SET provider = 'openai', llm_model = 'gpt-4o-mini' "
                "WHERE provider = 'ollama'"
            )
        )
        conn.execute(text("DELETE FROM org_providers WHERE provider = 'ollama'"))


def _migrate_legacy_org_codes():
    """Upgrade SLATE-* org IDs to FOS-{CompanyName}-#### format."""
    import re
    import secrets

    from sqlalchemy.orm import Session

    from app.models import Organization

    with Session(engine) as db:
        changed = False
        for org in db.query(Organization).all():
            if not (org.org_code or "").startswith("SLATE-"):
                continue
            slug = re.sub(r"[^A-Z0-9]", "", (org.name or "ORG").upper())[:20] or "ORG"
            for _ in range(40):
                code = f"FOS-{slug}-{secrets.randbelow(10000):04d}"
                clash = (
                    db.query(Organization)
                    .filter(Organization.org_code == code, Organization.id != org.id)
                    .first()
                )
                if not clash:
                    org.org_code = code
                    changed = True
                    break
        if changed:
            db.commit()
