// Cobrança automática de documentos — cliente da API.
import { apiRequest } from './api';

export interface DocRequest {
  id: number;
  companyId: number;
  companyName: string;
  nickname: string;
  email: string;
  whatsapp: string;
  competence: string;
  items: string[];
  dueDate: string;           // YYYY-MM-DD
  status: 'pending' | 'received' | 'cancelled';
  stagesSent: number[];
  lastSentAt: string | null;
  lastError: string | null;
  chatIds: string[];
  receivedAt: string | null;
  receivedVia: 'whatsapp' | 'manual' | null;
  receivedNote: string | null;
  createdAt: string;
}

export interface DocConfig {
  enabled: boolean;
  items: string[];
  dueDay: number;
  generateDay: number;
  stages: number[];
  sendHour: string;
  businessDaysOnly: boolean;
  channels: { whatsapp: boolean; email: boolean };
  categories: string[];
  autoStopOnFile: boolean;
  templates: { first: string; reminder: string; today: string; late: string; emailSubject: string };
}

export interface DocList {
  competence: string;
  today: string;
  dueDate: string;
  requests: DocRequest[];
  automation: { enabled: boolean; sendHour: string; stages: number[]; generateDay: number };
}

export interface DocEvent { id: number; kind: string; detail: string | null; agentName: string | null; createdAt: string }

export const docApi = {
  list: (competence?: string): Promise<DocList> =>
    apiRequest(`/doc-requests${competence ? `?competence=${encodeURIComponent(competence)}` : ''}`),
  config: (): Promise<{ config: DocConfig; defaults: DocConfig }> => apiRequest('/doc-requests/config'),
  saveConfig: (c: DocConfig): Promise<{ config: DocConfig }> => apiRequest('/doc-requests/config', { method: 'PUT', body: c }),
  preview: (c: Partial<DocConfig>): Promise<{ competence: string; dueDate: string; messages: Record<string, string> }> =>
    apiRequest('/doc-requests/preview', { method: 'POST', body: { config: c } }),
  generate: (body: { competence?: string; companyIds?: number[]; dryRun?: boolean }): Promise<{ competence: string; dueDate: string; created?: number; eligible: number; unreachable: string[] }> =>
    apiRequest('/doc-requests/generate', { method: 'POST', body }),
  create: (body: { companyId: number; competence: string; items?: string[]; dueDate?: string }) =>
    apiRequest('/doc-requests', { method: 'POST', body }),
  events: (id: number): Promise<DocEvent[]> => apiRequest(`/doc-requests/${id}/events`),
  received: (id: number, note?: string): Promise<DocRequest> => apiRequest(`/doc-requests/${id}/received`, { method: 'POST', body: { note } }),
  reopen: (id: number): Promise<DocRequest> => apiRequest(`/doc-requests/${id}/reopen`, { method: 'POST', body: {} }),
  cancel: (id: number): Promise<DocRequest> => apiRequest(`/doc-requests/${id}/cancel`, { method: 'POST', body: {} }),
  sendNow: (id: number): Promise<{ sent: string[]; errors: string[]; request: DocRequest }> => apiRequest(`/doc-requests/${id}/send-now`, { method: 'POST', body: {} }),
};

export const stageText = (s: number) => (s === 0 ? 'no prazo' : s < 0 ? `${-s}d antes` : `${s}d depois`);

export const shiftCompetence = (c: string, delta: number) => {
  const [m, y] = c.split('/').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
};

export const fmtDate = (ymd: string) => (ymd ? `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}` : '');
