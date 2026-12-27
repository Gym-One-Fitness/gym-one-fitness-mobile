import { z } from 'zod';

import type { PublicAuthConfig } from '@/config/publicConfig';

import { accountQueryKey } from './accountQueryScope';
import { getCurrentAccount } from './generated/gymOne';

export { accountQueryKey } from './accountQueryScope';

const accountSchema = z.object({ accountId: z.string().uuid() }).strict();
const problemSchema = z.object({
  type: z.string().min(1),
  title: z.string().min(1),
  status: z.number().int(),
  code: z.string().min(1),
  detail: z.string().min(1),
  traceId: z.string().min(1),
}).strict();
const safeTrace = /^[A-Za-z0-9._-]{1,128}$/;

export type AccountReadResult =
  | { kind: 'signed-in'; accountId: string }
  | { kind: 'sign-in-required'; traceId?: string }
  | { kind: 'denied'; traceId?: string }
  | { kind: 'unavailable'; traceId?: string };

export type AccountRequest = {
  config: Pick<PublicAuthConfig, 'apiOrigin'>;
  accessToken: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  signal?: AbortSignal;
};

function traceIdOf(value: string) {
  return safeTrace.test(value) ? value : undefined;
}

export function interpretAccountResponse(response: { status: number; data: unknown }): AccountReadResult {
  if (response.status === 200) {
    const parsed = accountSchema.safeParse(response.data);
    return parsed.success ? { kind: 'signed-in', accountId: parsed.data.accountId } : { kind: 'unavailable' };
  }
  if (response.status === 401 || response.status === 403) {
    const parsed = problemSchema.safeParse(response.data);
    if (!parsed.success) return { kind: 'unavailable' };
    if (response.status === 401 && parsed.data.code === 'AUTHENTICATION_REQUIRED') {
      const traceId = traceIdOf(parsed.data.traceId);
      return traceId ? { kind: 'sign-in-required', traceId } : { kind: 'sign-in-required' };
    }
    if (response.status === 403 && parsed.data.code === 'ACCOUNT_ACCESS_DENIED') {
      const traceId = traceIdOf(parsed.data.traceId);
      return traceId ? { kind: 'denied', traceId } : { kind: 'denied' };
    }
  }
  const problem = problemSchema.safeParse(response.data);
  const traceId = problem.success ? traceIdOf(problem.data.traceId) : undefined;
  return traceId ? { kind: 'unavailable', traceId } : { kind: 'unavailable' };
}

export async function readCurrentAccount(request: AccountRequest): Promise<AccountReadResult> {
  try {
    const response = await getCurrentAccount({
      requestContext: {
        origin: request.config.apiOrigin,
        accessToken: request.accessToken,
        fetchImpl: request.fetchImpl,
        timeoutMs: request.timeoutMs,
      },
      signal: request.signal,
    });
    return interpretAccountResponse(response);
  } catch {
    return { kind: 'unavailable' };
  }
}
