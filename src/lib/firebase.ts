import {
  getApps,
  initializeApp,
  type FirebaseApp,
  type FirebaseOptions,
} from "firebase/app";
import {
  getAuth,
  inMemoryPersistence,
  setPersistence,
  type Auth,
} from "firebase/auth";
import {
  doc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  memoryLocalCache,
  type Firestore,
} from "firebase/firestore";
import defaultAppletConfig from "../../firebase-applet-config.json";

const env = (import.meta.env ?? {}) as Record<string, string | undefined>;

function cleanEnv(key: string): string {
  const raw = (env[key] ?? "").trim();
  if (!raw || (raw.startsWith("<") && raw.endsWith(">"))) {
    return "";
  }
  return raw;
}

const envApiKey = cleanEnv("VITE_FIREBASE_API_KEY");
const envProjectId = cleanEnv("VITE_FIREBASE_PROJECT_ID");
const hasEnvOverride = Boolean(envApiKey && envProjectId);

export const firebaseConfig: FirebaseOptions = hasEnvOverride
  ? {
      apiKey: envApiKey,
      authDomain: cleanEnv("VITE_FIREBASE_AUTH_DOMAIN"),
      projectId: envProjectId,
      storageBucket: cleanEnv("VITE_FIREBASE_STORAGE_BUCKET"),
      messagingSenderId: cleanEnv("VITE_FIREBASE_MESSAGING_SENDER_ID"),
      appId: cleanEnv("VITE_FIREBASE_APP_ID"),
    }
  : {
      apiKey: defaultAppletConfig.apiKey,
      authDomain: defaultAppletConfig.authDomain,
      projectId: defaultAppletConfig.projectId,
      storageBucket: defaultAppletConfig.storageBucket,
      messagingSenderId: defaultAppletConfig.messagingSenderId,
      appId: defaultAppletConfig.appId,
    };

const envDatabaseId = cleanEnv("VITE_FIREBASE_DATABASE_ID");
export const firestoreDatabaseId: string | undefined = hasEnvOverride
  ? envDatabaseId ||
    (firebaseConfig.projectId === defaultAppletConfig.projectId
      ? defaultAppletConfig.firestoreDatabaseId || undefined
      : undefined)
  : defaultAppletConfig.firestoreDatabaseId || undefined;

export const app: FirebaseApp = initializeApp(firebaseConfig);
export const auth: Auth = getAuth(app);

const STAFF_CREATOR_APP_NAME = "staff-creator";

/**
 * Returns an isolated secondary Firebase Auth instance so Admin can create
 * new staff accounts via createUserWithEmailAndPassword without affecting
 * or signing out the primary Admin session.
 */
export async function getSecondaryStaffAuth(): Promise<Auth> {
  const existing = getApps().find((a) => a.name === STAFF_CREATOR_APP_NAME);
  const secondaryApp =
    existing ?? initializeApp(firebaseConfig, STAFF_CREATOR_APP_NAME);
  const secondaryAuth = getAuth(secondaryApp);
  try {
    await setPersistence(secondaryAuth, inMemoryPersistence);
  } catch {
    // Ignore persistence setup error in non-browser environments (Node/tsx)
  }
  return secondaryAuth;
}

// Online-only Firestore: memory-only cache (no IndexedDB offline persistence)
// with auto-detected long polling so connections succeed behind proxies,
// firewalls, sandboxed iframes, and restrictive mobile ISPs.
function createFirestoreInstance(): Firestore {
  try {
    const settings = {
      localCache: memoryLocalCache(),
      experimentalAutoDetectLongPolling: true,
    };
    return firestoreDatabaseId
      ? initializeFirestore(app, settings, firestoreDatabaseId)
      : initializeFirestore(app, settings);
  } catch {
    return firestoreDatabaseId
      ? getFirestore(app, firestoreDatabaseId)
      : getFirestore(app);
  }
}

export const db: Firestore = createFirestoreInstance();

export function isOfflineOrNetworkError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code =
    "code" in error && typeof (error as { code?: unknown }).code === "string"
      ? (error as { code: string }).code.toLowerCase()
      : "";
  const message =
    error instanceof Error
      ? error.message.toLowerCase()
      : String(error).toLowerCase();
  return (
    code === "unavailable" ||
    code === "deadline-exceeded" ||
    message.includes("the client is offline") ||
    message.includes("could not reach cloud firestore") ||
    message.includes("unavailable") ||
    message.includes("network")
  );
}

export enum OperationType {
  CREATE = "create",
  UPDATE = "update",
  DELETE = "delete",
  LIST = "list",
  GET = "get",
  WRITE = "write",
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid ?? null,
      email: auth.currentUser?.email ?? null,
      emailVerified: auth.currentUser?.emailVerified ?? null,
      isAnonymous: auth.currentUser?.isAnonymous ?? null,
      tenantId: auth.currentUser?.tenantId ?? null,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error("Firestore Error: ", JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function checkServerConnection(): Promise<boolean> {
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return false;
  }
  try {
    await getDocFromServer(doc(db, "meta", "store"));
    return true;
  } catch (error) {
    if (isOfflineOrNetworkError(error)) {
      return false;
    }
    return typeof navigator === "undefined" ? true : navigator.onLine;
  }
}

async function testConnection(): Promise<void> {
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return;
  }
  try {
    await getDocFromServer(doc(db, "test", "connection"));
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.includes("the client is offline")
    ) {
      console.error("Please check your Firebase configuration.");
    }
  }
}

void testConnection();
