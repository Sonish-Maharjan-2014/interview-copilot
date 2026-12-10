import type { AnswerStyle, Language } from "../types";

interface Option<T> {
  value: T;
  label: string;
}

export const ANSWER_STYLES: Option<AnswerStyle>[] = [
  { value: "concise", label: "Concise" },
  { value: "detailed", label: "Detailed" },
  { value: "star", label: "STAR (behavioural)" },
  { value: "technical", label: "Technical" },
];

export const TRANSCRIPT_LANGUAGES: Option<Language>[] = [
  { value: "auto", label: "Auto-detect (original script)" },
  { value: "en", label: "English" },
  { value: "ne-roman", label: "Roman Nepali (Nepali + English mix)" },
  { value: "ne", label: "Nepali (Devanagari)" },
];

export const ANSWER_LANGUAGES: Option<Language>[] = [
  { value: "auto", label: "Same as the question" },
  { value: "en", label: "English" },
  { value: "ne-roman", label: "Roman Nepali" },
  { value: "ne", label: "Nepali (Devanagari)" },
];

export const QUICK_ANSWER_LANGUAGES: Option<Language>[] = [
  { value: "auto", label: "🌐 Same as question" },
  { value: "en", label: "🌐 English" },
  { value: "ne-roman", label: "🌐 Roman Nepali" },
  { value: "ne", label: "🌐 नेपाली" },
];

export const REFERENCE_ACCEPT =
  ".pdf,.docx,.txt,.md,.markdown,.rst,.csv,.json,.yaml,.yml,.html,.tex,.ipynb,.py,.js,.ts,.tsx,.jsx," +
  ".java,.kt,.go,.rs,.c,.h,.cpp,.cs,.rb,.php,.swift,.sql,.sh,.png,.jpg,.jpeg,.webp";
export const CV_ACCEPT = ".pdf,.docx,.txt,.md,.png,.jpg,.jpeg,.webp";

export const fmtChars = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k chars` : `${n} chars`);
