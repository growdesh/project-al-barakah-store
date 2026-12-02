import { toEnDigits } from "./format";
import { normalizePhoneDigits } from "./handoverCalc";

export const INTERNAL_AUTH_DOMAIN = "growdeshit.com";

export function phoneToAuthEmail(phoneInput: string): string {
  const normalized = normalizePhoneDigits(phoneInput);
  if (!normalized) return "";
  return `${normalized}@${INTERNAL_AUTH_DOMAIN}`;
}

export function normalizePasswordInput(passwordInput: string): string {
  const raw =
    typeof passwordInput === "string"
      ? passwordInput
      : String(passwordInput ?? "");
  return toEnDigits(raw).trim();
}

export function stripInternalDomain(text: string): string {
  if (!text) return "";
  return text.replace(/@growdeshit\.com/gi, "");
}

export function mapFirebaseAuthError(
  error: unknown,
  fallback = "লগইন বা অ্যাকাউন্ট যাচাই করা যায়নি। আবার চেষ্টা করুন।",
): string {
  const code =
    error &&
    typeof error === "object" &&
    "code" in error &&
    typeof (error as { code?: unknown }).code === "string"
      ? (error as { code: string }).code.toLowerCase()
      : "";

  switch (code) {
    case "auth/invalid-credential":
    case "auth/wrong-password":
    case "auth/user-not-found":
    case "auth/invalid-email":
    case "auth/invalid-login-credentials":
      return "মোবাইল নম্বর অথবা পাসওয়ার্ড সঠিক নয়";
    case "auth/email-already-in-use":
      return "এই মোবাইল নম্বর দিয়ে ইতোমধ্যে একটি অ্যাকাউন্ট আছে";
    case "auth/weak-password":
      return "পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে";
    case "auth/too-many-requests":
      return "অনেকবার ভুল চেষ্টা হয়েছে। কিছুক্ষণ পর আবার চেষ্টা করুন।";
    case "auth/network-request-failed":
      return "ইন্টারনেট সংযোগে সমস্যা হয়েছে। সংযোগ পরীক্ষা করে আবার চেষ্টা করুন।";
    case "auth/user-disabled":
      return "এই অ্যাকাউন্টটি নিষ্ক্রিয় করা হয়েছে। অ্যাডমিনের সাথে যোগাযোগ করুন।";
    case "auth/requires-recent-login":
      return "নিরাপত্তার জন্য অনুগ্রহ করে আবার লগইন করে চেষ্টা করুন।";
    case "auth/operation-not-allowed":
      return "লগইন পদ্ধতি সক্রিয় নয়। অ্যাডমিনের সাথে যোগাযোগ করুন।";
    default:
      return fallback;
  }
}
