import { auth } from '../firebase';

/**
 * Returns the current signed-in user's Firebase ID token if available.
 * Never throws if the user is not signed in (returns null).
 */
export async function getFirebaseIdToken(forceRefresh = false): Promise<string | null> {
  try {
    const user = auth.currentUser;
    if (!user) return null;
    const token = await user.getIdToken(forceRefresh);
    return token || null;
  } catch {
    return null;
  }
}

/**
 * Builds standard JSON request headers including Authorization: Bearer <idToken>
 * when a user is signed into Firebase Auth.
 */
export async function buildAuthHeaders(
  extra: Record<string, string> = {},
  forceRefresh = false
): Promise<Record<string, string>> {
  const token = await getFirebaseIdToken(forceRefresh);
  if (token) {
    return {
      ...extra,
      Authorization: `Bearer ${token}`,
    };
  }
  return { ...extra };
}
