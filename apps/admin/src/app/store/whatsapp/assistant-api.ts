import { HttpClient, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type {
  OrderNoticeDto,
  AssistantPassDto,
  BusinessDto,
  ChannelInputDto,
  ChatMessageDto,
  ConnectionCheckDto,
  ConversationDetailDto,
  ConversationFilter,
  ConversationStatus,
  ConversationSummaryDto,
  InboxSummaryDto,
  OwnerLinkCodeDto,
  OwnerPanelDto,
  UpdateBusinessDto,
} from '@o-stores/contracts';
import { firstValueFrom } from 'rxjs';

/** Pedir un pase nuevo cuando al actual le quede menos de esto. */
const RENEW_BEFORE_MS = 60_000;

/**
 * Cliente del asistente Ota (servicio aparte). La API de O-stores da un pase
 * firmado de 15 minutos con el rol del usuario en la tienda; con él se llama
 * directo al asistente. No hay segundo inicio de sesión.
 */
@Injectable({ providedIn: 'root' })
export class AssistantApi {
  private readonly http = inject(HttpClient);
  private pass: (AssistantPassDto & { storeId: string; expires: number }) | null = null;
  private pending: Promise<AssistantPassDto & { storeId: string; expires: number }> | null = null;

  private async ensurePass(storeId: string, force = false) {
    const p = this.pass;
    if (!force && p && p.storeId === storeId && p.expires - Date.now() > RENEW_BEFORE_MS) return p;
    if (this.pending) return this.pending;
    this.pending = firstValueFrom(this.http.post<AssistantPassDto>(`/api/stores/${storeId}/assistant/pass`, {}))
      .then((dto) => (this.pass = { ...dto, storeId, expires: new Date(dto.expiresAt).getTime() }))
      .finally(() => (this.pending = null));
    return this.pending;
  }

  private async request<T>(storeId: string, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, body?: unknown, retried = false): Promise<T> {
    const pass = await this.ensurePass(storeId, retried);
    try {
      return await firstValueFrom(
        this.http.request<T>(method, `${pass.url}${path}`, {
          body,
          headers: new HttpHeaders({ Authorization: `Bearer ${pass.token}` }),
        }),
      );
    } catch (error) {
      // Pase vencido (o el asistente se reinició con otro secreto): uno nuevo y otra vez.
      if (!retried && error instanceof HttpErrorResponse && error.status === 401) {
        return this.request<T>(storeId, method, path, body, true);
      }
      throw error;
    }
  }

  business(storeId: string) {
    return this.request<BusinessDto>(storeId, 'GET', '/business');
  }
  update(storeId: string, body: UpdateBusinessDto) {
    return this.request<BusinessDto>(storeId, 'PATCH', '/business', body);
  }
  setChannel(storeId: string, body: ChannelInputDto) {
    return this.request<BusinessDto>(storeId, 'PUT', '/business/channel', body);
  }
  check(storeId: string) {
    return this.request<ConnectionCheckDto>(storeId, 'POST', '/business/check');
  }
  summary(storeId: string) {
    return this.request<InboxSummaryDto>(storeId, 'GET', '/business/summary');
  }
  conversations(storeId: string, filter: ConversationFilter, q = '') {
    const params = new URLSearchParams({ filter });
    if (q.trim()) params.set('q', q.trim());
    return this.request<ConversationSummaryDto[]>(storeId, 'GET', `/business/conversations?${params}`);
  }
  conversation(storeId: string, id: string) {
    return this.request<ConversationDetailDto>(storeId, 'GET', `/business/conversations/${id}`);
  }
  send(storeId: string, conversationId: string, text: string) {
    return this.request<ChatMessageDto>(storeId, 'POST', `/business/conversations/${conversationId}/messages`, { text });
  }
  setStatus(storeId: string, conversationId: string, status: ConversationStatus) {
    return this.request<void>(storeId, 'POST', `/business/conversations/${conversationId}/status`, { status });
  }
  regenerate(storeId: string, conversationId: string) {
    return this.request<void>(storeId, 'POST', `/business/conversations/${conversationId}/regenerate`, {});
  }
  approve(storeId: string, messageId: string, text?: string) {
    return this.request<ChatMessageDto>(storeId, 'POST', `/business/messages/${messageId}/approve`, text ? { text } : {});
  }
  discard(storeId: string, messageId: string) {
    return this.request<void>(storeId, 'POST', `/business/messages/${messageId}/discard`, {});
  }
  /** null: Ota aún no recibió el aviso de esa versión del pedido. */
  async orderNotice(storeId: string, orderId: string, version: number) {
    const res = await this.request<{ notice: OrderNoticeDto | null }>(storeId, 'GET', `/business/orders/${orderId}/notice?version=${version}`);
    return res.notice;
  }
  simulate(storeId: string, text: string, phone?: string, name?: string) {
    return this.request<{ conversationId: string }>(storeId, 'POST', '/business/simulator', { text, phone, name });
  }

  // ---- Ota para el dueño ----
  ownerPanel(storeId: string) {
    return this.request<OwnerPanelDto>(storeId, 'GET', '/business/owner');
  }
  ownerCode(storeId: string) {
    return this.request<OwnerLinkCodeDto>(storeId, 'POST', '/business/owner/code', {});
  }
  ownerUnlink(storeId: string, linkId: string) {
    return this.request<void>(storeId, 'DELETE', `/business/owner/links/${linkId}`);
  }
  ownerTestHistory(storeId: string) {
    return this.request<ChatMessageDto[]>(storeId, 'GET', '/business/owner/test');
  }
  ownerTest(storeId: string, text: string) {
    return this.request<ChatMessageDto[]>(storeId, 'POST', '/business/owner/test', { text });
  }
}

/** Mensaje de error para el usuario: el del asistente, o qué revisar si no responde. */
export function assistantError(error: unknown, fallback: string): string {
  if (error instanceof HttpErrorResponse) {
    if (error.status === 0) return 'No se pudo conectar con el asistente de WhatsApp. Revisa que esté en marcha';
    const message = (error.error as { message?: string } | null)?.message;
    if (message) return message;
  }
  return fallback;
}

/** Hora corta de La Paz para los mensajes: «14:05» hoy, «12 dic 14:05» antes. */
export function chatTime(iso: string): string {
  const date = new Date(iso);
  const tz = 'America/La_Paz';
  const day = (d: Date) => d.toLocaleDateString('es-BO', { timeZone: tz });
  const time = date.toLocaleTimeString('es-BO', { timeZone: tz, hour: '2-digit', minute: '2-digit' });
  if (day(date) === day(new Date())) return time;
  return `${date.toLocaleDateString('es-BO', { timeZone: tz, day: 'numeric', month: 'short' })} ${time}`;
}

/** +591 72097731 */
export function formatPhone(digits: string): string {
  return digits.startsWith('591') && digits.length === 11 ? `+591 ${digits.slice(3)}` : `+${digits}`;
}

