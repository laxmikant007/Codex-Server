export interface Env {
  DB: D1Database;
  GROK_KEY: string;
  APP_ENV: string;
  SESSION_SECRET: string;
  GOOGLE_CLIENT_ID: string;
  /** Resend API key (secret) and sender, e.g. "Codex <login@laxmikant.space>" (var). */
  RESEND_API_KEY?: string;
  EMAIL_FROM?: string;
}

export interface User {
  id: string;
  email: string | null;
  name: string | null;
  avatar_url: string | null;
  google_sub: string | null;
  created_at: string;
  updated_at: string;
}

export interface Conversation {
  id: string;
  user_id: string | null;
  title: string;
  model: string;
  system_prompt: string | null;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
}

export type MessageRole = 'system' | 'user' | 'assistant' | 'tool';
export type MessageStatus = 'pending' | 'streaming' | 'completed' | 'error' | 'cancelled';

export interface Message {
  id: string;
  conversation_id: string;
  role: MessageRole;
  content: string;
  model: string | null;
  status: MessageStatus;
  metadata: MessageMetadata | null;
  created_at: string;
  updated_at: string;
}

export interface MessageMetadata {
  finish_reason?: string;
  input_tokens?: number;
  output_tokens?: number;
  model?: string;
}

export interface UserPreferences {
  id: string;
  user_id: string | null;
  theme: 'light' | 'dark' | 'system';
  default_model: string;
  temperature: number;
  stream_responses: boolean;
  created_at: string;
  updated_at: string;
}

export interface ConversationSummary {
  id: string;
  conversation_id: string;
  summary: string;
  message_count: number;
  last_summarized_at: string;
}

// API request/response types
export interface ChatRequest {
  conversation_id?: string;
  message: string;
  model?: string;
  stream?: boolean;
}

export interface CreateConversationRequest {
  title?: string;
  model?: string;
  system_prompt?: string;
}

export interface UpdateConversationRequest {
  title?: string;
  model?: string;
  system_prompt?: string;
  archived_at?: string | null;
}

export interface SearchRequest {
  q: string;
  limit?: number;
}

export interface SearchResult {
  conversation_id: string;
  conversation_title: string;
  message_id?: string;
  message_excerpt?: string;
  created_at: string;
}

// Grok/OpenAI API types
export interface GrokMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface GrokChatRequest {
  model: string;
  messages: GrokMessage[];
  stream: boolean;
  temperature?: number;
  max_tokens?: number;
}

export interface GrokStreamChunk {
  id: string;
  object: string;
  created: number;
  model: string;
  choices: Array<{
    index: number;
    delta: {
      role?: string;
      content?: string;
    };
    finish_reason: string | null;
  }>;
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
}

export interface ConversationContext {
  systemMessages: GrokMessage[];
  summary: string | null;
  recentMessages: GrokMessage[];
}

export interface ApiError {
  error: {
    code: string;
    message: string;
  };
}
