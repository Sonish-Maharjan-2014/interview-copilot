export type Language = "auto" | "en" | "ne-roman" | "ne";
export type AnswerStyle = "concise" | "detailed" | "star" | "technical";
export type Speaker = "Interviewer" | "Me";

export interface ReferenceDoc {
  id: string;
  name: string;
  text: string;
  chars: number;
  method: "pdf" | "docx" | "text" | "gemini";
  enabled: boolean;
}

export interface Settings {
  apiKey: string;
  transcribeModel: string;
  answerModel: string;
  style: AnswerStyle;
  transcriptLanguage: Language;
  answerLanguage: Language;
  vadThreshold: number;
  silenceMs: number;
  fastMode: boolean;
  answerMyMic: boolean;
  autoAnswer: boolean;
  resume: string;
  job: string;
  notes: string;
  cvName: string;
  documents: ReferenceDoc[];
}

export interface TranscriptLine {
  id: string;
  speaker: Speaker;
  text: string;
  isQuestion: boolean;
  pending: boolean;
  time: string;
}

export interface AnswerEntry {
  question: string;
  text: string;
}

export interface Health {
  ok: boolean;
  server_key: boolean;
  transcribe_model: string;
  answer_model: string;
}

export interface Transcription {
  text: string;
  is_question: boolean;
}

export interface ExtractedDocument {
  name: string;
  text: string;
  chars: number;
  method: ReferenceDoc["method"];
  truncated: boolean;
}
