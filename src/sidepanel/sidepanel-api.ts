import type { PermissionsApiLike } from "../security/permissions";
import type { RuntimeClientLike } from "../shared/extension-client";

export interface SessionStorageChange {
  oldValue?: unknown;
  newValue?: unknown;
}

export interface SessionStorageLike {
  get(keys?: string | string[] | null): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
  onChanged?: {
    addListener(
      listener: (
        changes: Record<string, SessionStorageChange>,
        areaName?: string,
      ) => void,
    ): void;
  };
}

export interface SidePanelChromeApi {
  runtime: RuntimeClientLike;
  storage: {
    session: SessionStorageLike;
  };
  permissions: PermissionsApiLike;
}
