// Standalone API client for the Ludo & Carrom public server.
//
// Replaces the Muse space SDK's `createActionClient` with a plain fetch
// wrapper that speaks the exact same envelope the server implements:
//
//   Request:  POST /actions  { "action": "<name>", "args": {...}, "actionCallId": "<uuid>" }
//   Success:  HTTP 200  { "data": <action response> }
//   Failure:  HTTP 400  { "error": "<Bangla message>" }
//
// Error wording matches what the SDK client showed the user: a short
// single-line message that is the action's own error (e.g. a Bangla refusal)
// is thrown verbatim; validation/crash text and anything else becomes the
// generic "Something went wrong" notice, and a dropped connection becomes
// the "could not confirm the result" notice.

export interface Profile {
  id: number;
  code: string;
  name: string;
  phone: string;
  avatar: string;
  flag: string;
  level: number;
  xp: number;
  xpIntoLevel: number;
  xpForNextLevel: number;
  coins: number;
  referCode: string;
  hasDeposited: boolean;
  banned: boolean;
  payoutMethod: "bkash" | "nagad" | null;
  payoutNumber: string | null;
  joinedAt: string;
}

export interface RequestRow {
  id: number;
  userId: number;
  userCode: string;
  userName: string;
  amount: number;
  method: "bkash" | "nagad";
  detail: string;
  txnId: string | null;
  status: string;
  createdAt: string;
}

export interface LedgerRow {
  id: number;
  userId: number;
  userCode: string;
  userName: string;
  kind: "topup" | "withdraw" | "manual" | "referral";
  delta: number;
  balanceAfter: number;
  note: string;
  createdAt: string;
}

export interface AuthResponse {
  token: string;
  profile: Profile;
}

export interface MeResponse {
  profile: Profile;
  pendingTopups: number;
  pendingWithdraws: number;
  invitedCount: number;
  referralEarned: number;
  referralPendingCount: number;
  referrerCode: string | null;
}

export interface AdminOverviewResponse {
  totalUsers: number;
  bannedUsers: number;
  totalCoins: number;
  pendingTopups: number;
  pendingTopupAmount: number;
  pendingWithdraws: number;
  pendingWithdrawAmount: number;
  approvedTopupTotal: number;
  paidWithdrawTotal: number;
}

export interface AdminUserHit {
  profile: Profile;
  pendingTopups: number;
  pendingWithdraws: number;
}

export interface AdminUserDetailResponse {
  profile: Profile;
  topups: RequestRow[];
  withdraws: RequestRow[];
  history: LedgerRow[];
}

export interface Api {
  register(args: {
    name: string;
    phone: string;
    password: string;
    referCode?: string;
  }): Promise<AuthResponse>;
  login(args: { phone: string; password: string }): Promise<AuthResponse>;
  logout(args: { token: string }): Promise<{ ok: true }>;
  me(args: { token: string }): Promise<MeResponse>;
  updateProfile(args: {
    token: string;
    name: string;
    avatar: string;
    flag: string;
  }): Promise<{ profile: Profile }>;
  requestPasswordReset(args: { phone: string }): Promise<{ code: string }>;
  resetPassword(args: {
    phone: string;
    code: string;
    newPassword: string;
  }): Promise<{ ok: true }>;
  savePayout(args: {
    token: string;
    method: "bkash" | "nagad";
    number: string;
  }): Promise<{ profile: Profile }>;
  submitTopup(args: {
    token: string;
    amount: number;
    method: "bkash" | "nagad";
    senderNumber: string;
    txnId: string;
  }): Promise<{ requestId: number }>;
  submitWithdraw(args: {
    token: string;
    amount: number;
  }): Promise<{ requestId: number; balance: number }>;
  myActivity(args: { token: string }): Promise<{
    topups: RequestRow[];
    withdraws: RequestRow[];
    history: LedgerRow[];
  }>;
  recordMatch(args: {
    token: string;
    game: "ludo" | "carrom";
    won: boolean;
  }): Promise<{ xp: number; level: number; gained: number }>;
  adminLogin(args: { password: string }): Promise<{ adminToken: string }>;
  adminLogout(args: { adminToken: string }): Promise<{ ok: true }>;
  adminOverview(args: { adminToken: string }): Promise<AdminOverviewResponse>;
  adminListTopups(args: {
    adminToken: string;
    status?: "all" | "pending" | "approved" | "rejected";
  }): Promise<{ requests: RequestRow[] }>;
  adminListWithdraws(args: {
    adminToken: string;
    status?: "all" | "pending" | "paid" | "rejected";
  }): Promise<{ requests: RequestRow[] }>;
  adminResolveTopup(args: {
    adminToken: string;
    requestId: number;
    decision: "approve" | "reject";
  }): Promise<{
    ok: true;
    newBalance: number | null;
    referralPaidTo: string | null;
    referralPendingFor: string | null;
    releasedBonuses: number;
  }>;
  adminResolveWithdraw(args: {
    adminToken: string;
    requestId: number;
    decision: "paid" | "reject";
  }): Promise<{ ok: true; refundedTo: string | null }>;
  adminSearchUsers(args: {
    adminToken: string;
    query?: string;
  }): Promise<{ users: AdminUserHit[] }>;
  adminAdjustCoins(args: {
    adminToken: string;
    userCode: string;
    mode: "add" | "deduct" | "set";
    amount: number;
    note?: string;
  }): Promise<{
    ok: true;
    userCode: string;
    userName: string;
    delta: number;
    newBalance: number;
  }>;
  adminUserDetail(args: {
    adminToken: string;
    userId: number;
  }): Promise<AdminUserDetailResponse>;
  adminSetBan(args: {
    adminToken: string;
    userId: number;
    banned: boolean;
  }): Promise<{
    ok: true;
    userCode: string;
    userName: string;
    banned: boolean;
  }>;
  adminHistory(args: {
    adminToken: string;
    kind?: "all" | "topup" | "withdraw" | "manual" | "referral";
  }): Promise<{ entries: LedgerRow[] }>;
}

export type ApiResponse<TApi, K extends keyof TApi> = Awaited<
  ReturnType<TApi[K] extends (...args: never[]) => unknown ? TApi[K] : never>
>;
export type ApiRequest<TApi, K extends keyof TApi> = Parameters<
  TApi[K] extends (...args: never[]) => unknown ? TApi[K] : never
>[0];

// Same classification the SDK client used to decide whether a server error
// is the action's own message (shown verbatim) or a crash/validation dump
// (shown as the generic notice).
const CRASH_TEXT =
  /^[A-Za-z]*(?:Error|Exception)\b|^invalid args\b|^Failed query\b|^\s*[{[]|\bat \S+:\d+:\d+/;
const RETRY_MESSAGE = "Something went wrong. Please try again.";
const BUSY_MESSAGE =
  "The app is busy right now. Please try again in a moment.";
const OUTCOME_UNKNOWN_MESSAGE =
  "The app could not confirm the result. Reload to check your changes before trying again.";

function isActionsOwnMessage(text: string): boolean {
  return (
    text.length > 0 &&
    text.length <= 500 &&
    !text.includes("\n") &&
    !CRASH_TEXT.test(text)
  );
}

function createActionCallId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  return `action-${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2)}`;
}

// Absolute path, so the endpoint is /actions no matter which page the app
// was opened on ("/" or "/admin").
const ENDPOINT = "/actions";

async function callAction(name: string, args: unknown): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        action: name,
        args: args ?? {},
        actionCallId: createActionCallId(),
      }),
    });
  } catch {
    throw new Error(OUTCOME_UNKNOWN_MESSAGE);
  }
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  if (!response.ok) {
    const err =
      body !== null && typeof body === "object" && "error" in body
        ? (body as { error?: unknown }).error
        : undefined;
    const text = typeof err === "string" ? err : "";
    if (text && isActionsOwnMessage(text)) throw new Error(text);
    if (response.status === 429 || response.status >= 502) {
      throw new Error(BUSY_MESSAGE);
    }
    throw new Error(RETRY_MESSAGE);
  }
  if (
    body !== null &&
    typeof body === "object" &&
    "error" in body &&
    (body as { error?: unknown }).error
  ) {
    throw new Error(
      `action ${name} error: ${String((body as { error: unknown }).error)}`,
    );
  }
  return (body as { data?: unknown } | null)?.data;
}

const ACTION_NAMES = [
  "register",
  "login",
  "logout",
  "me",
  "updateProfile",
  "requestPasswordReset",
  "resetPassword",
  "savePayout",
  "submitTopup",
  "submitWithdraw",
  "myActivity",
  "recordMatch",
  "adminLogin",
  "adminLogout",
  "adminOverview",
  "adminListTopups",
  "adminListWithdraws",
  "adminResolveTopup",
  "adminResolveWithdraw",
  "adminSearchUsers",
  "adminAdjustCoins",
  "adminUserDetail",
  "adminSetBan",
  "adminHistory",
] as const;

export const api = Object.fromEntries(
  ACTION_NAMES.map((name) => [
    name,
    (args: unknown) => callAction(name, args),
  ]),
) as unknown as Api;
