/**
 * Permission architecture for WTJSE.
 *
 * Required permissions are declared in manifest.json. Broad website access is
 * optional and is requested only while handling the user's explicit click in
 * Settings. Phase 1 never injects a script and never reads page content.
 */

export const REQUIRED_PERMISSIONS = [
  "tabs",
  "storage",
  "sidePanel",
  "scripting",
  "activeTab",
] as const;

export const SITE_ACCESS_ORIGINS = [
  "http://*/*",
  "https://*/*",
] as const;

/** Optional loopback access used only for the local JARVIS bridge. */
export const JARVIS_HOST_ORIGINS = [
  "http://127.0.0.1/*",
  "http://localhost/*",
] as const;

export interface PermissionRequest {
  origins: string[];
}

export interface PermissionsApiLike {
  contains(permissions: PermissionRequest): Promise<boolean>;
  request(permissions: PermissionRequest): Promise<boolean>;
  remove(permissions: PermissionRequest): Promise<boolean>;
}

export interface PermissionExplanation {
  id: string;
  kind: "required" | "optional_host";
  why: string;
  browserPrompt: string;
}

export const PERMISSION_EXPLANATIONS: readonly PermissionExplanation[] = [
  {
    id: "tabs",
    kind: "required",
    why: "Reads tab metadata (title, URL and identifiers) for explicit Open Tabs, Current Page and Research actions. It does not read page contents by itself.",
    browserPrompt:
      "Chrome/Edge may show \"Read your browsing history\" for the tabs permission when installing.",
  },
  {
    id: "storage",
    kind: "required",
    why: "Stores extension lifecycle state and settings locally. It holds no page content, form values or credentials.",
    browserPrompt:
      "Chrome/Edge does not normally show a separate install warning for local extension storage.",
  },
  {
    id: "sidePanel",
    kind: "required",
    why: "Lets the WTJSE popup open the WTJSE side panel.",
    browserPrompt: "Chrome/Edge does not normally show a separate warning for sidePanel.",
  },
  {
    id: "scripting",
    kind: "required",
    why: "Injects a bounded content script after the user grants site access or uses the activeTab gesture for explicit page or selected-tab reads. It grants no site access by itself.",
    browserPrompt:
      "Site access warnings come from the matched host permissions, not from scripting alone.",
  },
  {
    id: "activeTab",
    kind: "required",
    why: "Allows temporary access to the current tab only after an explicit user action.",
    browserPrompt:
      "Chrome/Edge may include the browser's active-tab access notice; no persistent site access is granted.",
  },
  {
    id: "optional_host_permissions",
    kind: "optional_host",
    why: "Optional access to all HTTP and HTTPS websites for explicit, on-demand page reading. It is not requested at install and is used only when the user clicks Read current page or Read selected tabs.",
    browserPrompt:
      "While granting, Chrome/Edge shows \"Read and change all your data on all websites\" or similar wording. Revoking removes that access.",
  },
  {
    id: "optional_local_jarvis",
    kind: "optional_host",
    why: "Optional loopback access (127.0.0.1 and localhost) for the local JARVIS bridge. It is not requested at install; the user grants it in Settings.",
    browserPrompt:
      "Chrome/Edge shows a local-network/loopback host access prompt for 127.0.0.1 and localhost. No external website access is included.",
  },
];

export async function hasSiteAccess(
  api: PermissionsApiLike,
): Promise<boolean> {
  try {
    return await api.contains({ origins: [...SITE_ACCESS_ORIGINS] });
  } catch {
    return false;
  }
}

export async function requestSiteAccess(
  api: PermissionsApiLike,
): Promise<boolean> {
  try {
    return await api.request({ origins: [...SITE_ACCESS_ORIGINS] });
  } catch {
    return false;
  }
}

export async function revokeSiteAccess(
  api: PermissionsApiLike,
): Promise<boolean> {
  try {
    return await api.remove({ origins: [...SITE_ACCESS_ORIGINS] });
  } catch {
    return false;
  }
}

export async function hasJarvisAccess(
  api: PermissionsApiLike,
): Promise<boolean> {
  try {
    return await api.contains({ origins: [...JARVIS_HOST_ORIGINS] });
  } catch {
    return false;
  }
}

export async function requestJarvisAccess(
  api: PermissionsApiLike,
): Promise<boolean> {
  try {
    return await api.request({ origins: [...JARVIS_HOST_ORIGINS] });
  } catch {
    return false;
  }
}

export async function revokeJarvisAccess(
  api: PermissionsApiLike,
): Promise<boolean> {
  try {
    return await api.remove({ origins: [...JARVIS_HOST_ORIGINS] });
  } catch {
    return false;
  }
}
