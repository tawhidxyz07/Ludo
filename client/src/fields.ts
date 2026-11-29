// Static form-input attributes, generated verbatim from the server's
// zod request schemas (the same values the @hatch/space-sdk `actionFields`
// Bun macro used to inline at build time). Regenerate with:
//   bun /tmp/dump-fields.ts > /tmp/fields.json   (run from the space root)
//   node /tmp/gen-fields.mjs
// The server still enforces every limit; these only drive the browser's
// built-in input validation (minLength/maxLength/min/max/required).

export interface InputProps {
  name: string;
  minLength?: number;
  maxLength?: number;
  required?: boolean;
  type?: string;
  step?: number | "any";
  min?: number;
  max?: number;
}

export const FIELDS = {
  register: {
    name: { name: "name", minLength: 2, required: true, maxLength: 40 },
    phone: { name: "phone", minLength: 11, required: true, maxLength: 15 },
    password: { name: "password", minLength: 4, required: true, maxLength: 64 },
    referCode: { name: "referCode", maxLength: 16 },
  },
  login: {
    phone: { name: "phone", minLength: 11, required: true, maxLength: 15 },
    password: { name: "password", minLength: 1, required: true, maxLength: 64 },
  },
  logout: {
    token: { name: "token", minLength: 1, required: true },
  },
  me: {
    token: { name: "token", minLength: 1, required: true },
  },
  updateProfile: {
    token: { name: "token", minLength: 1, required: true },
    name: { name: "name", minLength: 2, required: true, maxLength: 40 },
    avatar: { name: "avatar", minLength: 1, required: true, maxLength: 8 },
    flag: { name: "flag", minLength: 1, required: true, maxLength: 8 },
  },
  requestPasswordReset: {
    phone: { name: "phone", minLength: 11, required: true, maxLength: 15 },
  },
  resetPassword: {
    phone: { name: "phone", minLength: 11, required: true, maxLength: 15 },
    code: { name: "code", minLength: 6, required: true, maxLength: 6 },
    newPassword: { name: "newPassword", minLength: 4, required: true, maxLength: 64 },
  },
  savePayout: {
    token: { name: "token", minLength: 1, required: true },
    method: { name: "method" },
    number: { name: "number", minLength: 11, required: true, maxLength: 11 },
  },
  submitTopup: {
    token: { name: "token", minLength: 1, required: true },
    amount: { name: "amount", type: "number", step: 1, required: true, min: 300, max: 1000000 },
    method: { name: "method" },
    senderNumber: { name: "senderNumber", minLength: 11, required: true, maxLength: 15 },
    txnId: { name: "txnId", minLength: 4, required: true, maxLength: 32 },
  },
  submitWithdraw: {
    token: { name: "token", minLength: 1, required: true },
    amount: { name: "amount", type: "number", step: 1, required: true, min: 500, max: 1000000 },
  },
  myActivity: {
    token: { name: "token", minLength: 1, required: true },
  },
  recordMatch: {
    token: { name: "token", minLength: 1, required: true },
    game: { name: "game" },
    won: { name: "won" },
  },
  adminLogin: {
    password: { name: "password", minLength: 4, required: true, maxLength: 64 },
  },
  adminLogout: {
    adminToken: { name: "adminToken", minLength: 1, required: true },
  },
  adminOverview: {
    adminToken: { name: "adminToken", minLength: 1, required: true },
  },
  adminListTopups: {
    adminToken: { name: "adminToken", minLength: 1, required: true },
    status: { name: "status" },
  },
  adminResolveTopup: {
    adminToken: { name: "adminToken", minLength: 1, required: true },
    requestId: { name: "requestId", type: "number", step: 1, required: true, min: 1 },
    decision: { name: "decision" },
  },
  adminListWithdraws: {
    adminToken: { name: "adminToken", minLength: 1, required: true },
    status: { name: "status" },
  },
  adminResolveWithdraw: {
    adminToken: { name: "adminToken", minLength: 1, required: true },
    requestId: { name: "requestId", type: "number", step: 1, required: true, min: 1 },
    decision: { name: "decision" },
  },
  adminSearchUsers: {
    adminToken: { name: "adminToken", minLength: 1, required: true },
    query: { name: "query", maxLength: 60 },
  },
  adminAdjustCoins: {
    adminToken: { name: "adminToken", minLength: 1, required: true },
    userCode: { name: "userCode", minLength: 3, required: true, maxLength: 16 },
    mode: { name: "mode" },
    amount: { name: "amount", type: "number", step: 1, required: true, min: 0, max: 10000000 },
    note: { name: "note", maxLength: 120 },
  },
  adminUserDetail: {
    adminToken: { name: "adminToken", minLength: 1, required: true },
    userId: { name: "userId", type: "number", step: 1, required: true, min: 1 },
  },
  adminSetBan: {
    adminToken: { name: "adminToken", minLength: 1, required: true },
    userId: { name: "userId", type: "number", step: 1, required: true, min: 1 },
    banned: { name: "banned" },
  },
  adminHistory: {
    adminToken: { name: "adminToken", minLength: 1, required: true },
    kind: { name: "kind" },
  },
} as const;
