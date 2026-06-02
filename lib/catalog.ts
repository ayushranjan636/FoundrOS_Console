/** AI employee catalog — users pick from this during org setup. */
export interface EmployeeCatalogItem {
  templateId: string;
  name: string;
  role: string;
  department: string;
  emoji: string;
  gender: "female" | "male";
  defaultProvider: "openai" | "anthropic" | "gemini";
  defaultVoice: string;
  avatar: string;
  color: string;
  isManager: boolean;
  tools: string[];
  /** Shown on "Describe role" button in team picker */
  roleDescription: string;
  /** What this AI is best for — helps users decide */
  bestFor: string[];
}

function av(seed: string, bg: string) {
  return `https://api.dicebear.com/9.x/notionists/svg?seed=${encodeURIComponent(seed)}&backgroundColor=${bg}&radius=50`;
}

export const EMPLOYEE_CATALOG: EmployeeCatalogItem[] = [
  {
    templateId: "maya",
    name: "Maya",
    role: "Chief of Staff",
    department: "Leadership",
    emoji: "🧑‍💼",
    gender: "female",
    defaultProvider: "anthropic",
    defaultVoice: "priya",
    avatar: av("Maya", "c0aede"),
    color: "#8a6dff",
    isManager: true,
    tools: [],
    roleDescription:
      "आपकी AI मैनेजर। टीम को टास्क देती है, प्रोग्रेस ट्रैक करती है, और आपको हर अपडेट संक्षेप में बताती है।",
    bestFor: ["Delegation", "Strategy", "Team coordination", "Founder updates"],
  },
  {
    templateId: "riya",
    name: "Riya",
    role: "Social Media Lead",
    department: "Marketing",
    emoji: "📱",
    gender: "female",
    defaultProvider: "gemini",
    defaultVoice: "suhani",
    avatar: av("Riya", "ffd5dc"),
    color: "#ff6fa5",
    isManager: false,
    tools: ["draft_social_post"],
    roleDescription:
      "Instagram, LinkedIn और X के लिए क्रिएटिव पोस्ट, कैप्शन और कंटेंट कैलेंडर बनाती है।",
    bestFor: ["Social posts", "Hashtags", "Daily content", "Campaign captions"],
  },
  {
    templateId: "kabir",
    name: "Kabir",
    role: "School Outreach Specialist",
    department: "Partnerships",
    emoji: "🏫",
    gender: "male",
    defaultProvider: "openai",
    defaultVoice: "shubh",
    avatar: av("Kabir", "b6e3f4"),
    color: "#34d399",
    isManager: false,
    tools: ["draft_email"],
    roleDescription:
      "स्कूल, प्रिंसिपल और टीचर्स को warm outreach ईमेल और partnership pitches लिखता है।",
    bestFor: ["School emails", "Partnerships", "Principal outreach", "B2B intro"],
  },
  {
    templateId: "tara",
    name: "Tara",
    role: "Marketing Strategist",
    department: "Marketing",
    emoji: "📣",
    gender: "female",
    defaultProvider: "gemini",
    defaultVoice: "ritu",
    avatar: av("Tara", "ffe7ba"),
    color: "#fbbf24",
    isManager: false,
    tools: ["draft_marketing_plan"],
    roleDescription:
      "मार्केटिंग प्लान, ग्रोथ स्ट्रैटेजी, कैंपेन आइडिया और positioning तैयार करती है।",
    bestFor: ["Marketing plans", "Growth", "Campaign strategy", "Positioning"],
  },
  {
    templateId: "veer",
    name: "Veer",
    role: "Sales Lead",
    department: "Sales",
    emoji: "💼",
    gender: "male",
    defaultProvider: "openai",
    defaultVoice: "ashutosh",
    avatar: av("Veer", "d1d4f9"),
    color: "#4facfe",
    isManager: false,
    tools: ["draft_sales_pitch", "draft_email"],
    roleDescription:
      "सेल्स पिच, cold outreach, follow-up ईमेल और lead nurturing में expert है।",
    bestFor: ["Sales pitch", "Cold email", "Follow-ups", "Lead lists"],
  },
];

export function getCatalogItem(id: string) {
  return EMPLOYEE_CATALOG.find((e) => e.templateId === id);
}

export const MANAGERS = EMPLOYEE_CATALOG.filter((e) => e.isManager);
export const SPECIALISTS = EMPLOYEE_CATALOG.filter((e) => !e.isManager);
