"""Integration plugin catalog — social, email, productivity."""

INTEGRATION_CATALOG: list[dict] = [
    # Social
    {"provider": "instagram", "label": "Instagram", "category": "social", "description": "Publish posts, stories, and DMs via Meta API"},
    {"provider": "linkedin", "label": "LinkedIn", "category": "social", "description": "Company page posts and lead outreach"},
    {"provider": "facebook", "label": "Facebook", "category": "social", "description": "Page management and ad insights"},
    {"provider": "twitter", "label": "X (Twitter)", "category": "social", "description": "Posts and engagement tracking"},
    {"provider": "youtube", "label": "YouTube", "category": "social", "description": "Channel analytics and uploads"},
    {"provider": "whatsapp_business", "label": "WhatsApp Business", "category": "social", "description": "Customer messaging and broadcasts"},
    # Email
    {"provider": "zoho_mail", "label": "Zoho Mail", "category": "email", "description": "Send and sync org email"},
    {"provider": "gmail", "label": "Gmail", "category": "email", "description": "Google Workspace mail"},
    {"provider": "outlook", "label": "Microsoft Outlook", "category": "email", "description": "Office 365 email integration"},
    # Google workspace
    {"provider": "google_sheets", "label": "Google Sheets", "category": "productivity", "description": "Spreadsheets and reporting"},
    {"provider": "google_docs", "label": "Google Docs", "category": "productivity", "description": "Documents and briefs"},
    {"provider": "google_drive", "label": "Google Drive", "category": "productivity", "description": "File storage and sharing"},
    # Productivity & CRM
    {"provider": "slack", "label": "Slack", "category": "productivity", "description": "Team notifications and channels"},
    {"provider": "notion", "label": "Notion", "category": "productivity", "description": "Wiki and project docs"},
    {"provider": "hubspot", "label": "HubSpot", "category": "crm", "description": "CRM, deals, and contacts"},
    {"provider": "zoho_crm", "label": "Zoho CRM", "category": "crm", "description": "Sales pipeline and leads"},
    {"provider": "stripe", "label": "Stripe", "category": "payments", "description": "Payments and revenue data"},
    {"provider": "razorpay", "label": "Razorpay", "category": "payments", "description": "INR payments for India"},
]

ALLOWED_PROVIDERS = {p["provider"] for p in INTEGRATION_CATALOG}

CATEGORY_LABELS = {
    "social": "Social media",
    "email": "Email",
    "productivity": "Productivity",
    "crm": "CRM & sales",
    "payments": "Payments",
}
