import { ExtensionContext, window } from 'vscode';
import { BaseStorageManager } from './baseStorageManager';
import { KsmService } from '../../services/ksm';
import { StatusBarSpinner } from '../../utils/helper';
import { IFolder, IKsmGetFoldersResponse } from '../../types';
import { logger } from '../../utils/logger';
import {
  KSM_ERROR_MESSAGES,
  KSM_INFO_MESSAGES,
  KSM_WARNING_MESSAGES,
} from '../../utils/ksm-messages';
import { CreateOptions } from '@keeper-security/secrets-manager-core';
import {
  CLI_FOLDER_SOURCE_LEGACY,
  CLI_FOLDER_SOURCE_NESTED_SHARE_FOLDER,
} from '../../utils/constants';

/**
 * Base class for errors about the folder chosen with "Choose Folder". Its
 * message is written for the user, so handlers show it as is.
 */
export class KsmFolderError extends Error {
  constructor(message: string, name: string) {
    super(message);
    this.name = name;
  }
}

/**
 * Thrown when the folder chosen with "Choose Folder" is no longer shared to
 * the application. The saved selection is cleared before this is thrown, so
 * the next command prompts for a folder again.
 */
export class SelectedFolderUnavailableError extends KsmFolderError {
  constructor() {
    super(
      KSM_ERROR_MESSAGES.SELECTED_FOLDER_UNAVAILABLE,
      'SelectedFolderUnavailableError'
    );
  }
}

/**
 * Thrown when the selected classic subfolder is listed but the shared folder
 * above it is not, so there is no shared folder to create the record under.
 * The selection is kept: the folder itself is still shared.
 */
export class FolderParentUnavailableError extends KsmFolderError {
  constructor() {
    super(
      KSM_ERROR_MESSAGES.SELECTED_FOLDER_PARENT_UNAVAILABLE,
      'FolderParentUnavailableError'
    );
  }
}

/** Why `resolveCreateOptions` could not build options for the selection. */
export type CreateOptionsResult =
  | { options: CreateOptions }
  | { reason: 'not-listed' | 'parent-missing' };

// createSecret2 throws this KeeperError when the target folder is not shared
// to the application (any more), e.g. "folder key for <uid> not found".
const FOLDER_KEY_NOT_FOUND = /folder key for \S+ not found/i;

// Listing NSF folders downloads every accessible record, so a folder list is
// reused briefly instead of being fetched again for every command step.
const FOLDERS_CACHE_TTL_MS = 30_000;

interface FoldersCacheEntry {
  folders: IKsmGetFoldersResponse[];
  fetchedAt: number;
  // true when the list holds classic folders only (NSF listing skipped)
  nsfListingSkipped: boolean;
}

export class KsmStorageManager extends BaseStorageManager {
  private foldersCache: FoldersCacheEntry | null = null;

  constructor(
    context: ExtensionContext,
    spinner: StatusBarSpinner,
    private ksmService: KsmService
  ) {
    super(context, spinner);
  }

  // NSF folders with no records are not returned by the SDK, so say so
  protected getFolderSelectionHint(): string {
    return KSM_INFO_MESSAGES.EMPTY_NSF_FOLDER_HINT;
  }

  async ensureValidStorage(): Promise<boolean> {
    return await super.ensureValidStorage(
      this.fetchAvailableFolders.bind(this)
    );
  }

  async fetchAvailableFolders(): Promise<{
    availableFolders: IFolder[];
    rootFolder: IFolder;
  }> {
    logger.logDebug('Fetching folders from Keeper vault');
    const { folders, nsfListingSkipped } = await this.loadFolders();
    if (nsfListingSkipped) {
      window.showWarningMessage(
        KSM_WARNING_MESSAGES.NSF_FOLDERS_UNAVAILABLE(
          this.ksmService.nsfListingSkippedReason
        )
      );
    }

    logger.logDebug(`Retrieved ${folders.length} folders from vault`);

    const foldersWithPaths = this.resolveFolderPaths(folders);

    return {
      availableFolders: foldersWithPaths,
      rootFolder: foldersWithPaths[0],
    };
  }

  /**
   * Fetches the folder list from KSM and caches it.
   */
  private async loadFolders(): Promise<FoldersCacheEntry> {
    const folders = await this.ksmService.executeKsmCommand(() =>
      this.ksmService.getFolders()
    );
    this.foldersCache = {
      folders,
      fetchedAt: Date.now(),
      nsfListingSkipped: this.ksmService.nsfListingSkipped,
    };
    return this.foldersCache;
  }

  /**
   * Returns the `createSecret2` options for the selected folder, reusing the
   * folder list fetched moments ago when there is one.
   *
   * - Selected NSF folder missing from a classic-only list (NSF listing was
   *   skipped): the folder is used as is. `createSecret2` checks its folder key
   *   with a folder-filtered request, and `resolveCreateError` handles a
   *   folder that really is gone.
   * - Selected folder no longer listed: the selection is cleared and
   *   `SelectedFolderUnavailableError` is thrown, so the next run prompts.
   * - Classic subfolder whose shared folder is not listed:
   *   `FolderParentUnavailableError` is thrown and the selection is kept.
   */
  async getCreateOptions(): Promise<CreateOptions> {
    const cache = this.foldersCache;
    const { folders, nsfListingSkipped } =
      cache && Date.now() - cache.fetchedAt < FOLDERS_CACHE_TTL_MS
        ? cache
        : await this.loadFolders();
    const selected = this.getCurrentStorage();

    const result = this.resolveCreateOptions(folders);
    if ('options' in result) {
      return result.options;
    }

    if (result.reason === 'parent-missing') {
      logger.logError(
        `Shared folder above the selected folder is not available to this application: ${selected?.name ?? 'none'}`
      );
      throw new FolderParentUnavailableError();
    }

    if (
      nsfListingSkipped &&
      selected?.folderUid &&
      selected.source === CLI_FOLDER_SOURCE_NESTED_SHARE_FOLDER
    ) {
      logger.logDebug(
        `NSF folders were not listed; creating directly in the selected NSF folder: ${selected.name}`
      );
      return { folderUid: selected.folderUid };
    }

    logger.logError(
      `Selected folder is not available to this application: ${selected?.name ?? 'none'}`
    );
    this.clearSelection();
    throw new SelectedFolderUnavailableError();
  }

  /**
   * Maps an error from creating a record to the error to report. The SDK's
   * "folder key not found" error means the selected folder is no longer shared
   * to the application (the cached folder list can be up to 30 s old), so the
   * selection is cleared and `SelectedFolderUnavailableError` is returned.
   * Any other error is returned unchanged.
   */
  resolveCreateError(error: unknown): unknown {
    if (
      error instanceof Error &&
      !(error instanceof SelectedFolderUnavailableError) &&
      FOLDER_KEY_NOT_FOUND.test(error.message)
    ) {
      logger.logError(
        `Selected folder is no longer shared to this application: ${this.getCurrentStorage()?.name ?? 'none'}`,
        error
      );
      this.clearSelection();
      return new SelectedFolderUnavailableError();
    }
    return error;
  }

  private clearSelection(): void {
    this.foldersCache = null;
    this.setCurrentStorage(null);
  }

  resolveFolderPaths(folders: IKsmGetFoldersResponse[]): IFolder[] {
    logger.logDebug(`Resolving paths for ${folders.length} folders`);
    // Map folderUid to folder for quick lookup
    const folderMap = new Map<string, IKsmGetFoldersResponse>();
    folders.forEach((folder) => folderMap.set(folder.folderUid, folder));

    const result = folders.map((folder) => {
      const pathParts: string[] = [folder.name];
      let currentParentUid = folder.parentUid || '/';

      while (currentParentUid !== '/') {
        const parent = folderMap.get(currentParentUid);
        if (!parent) {
          break;
        }
        pathParts.unshift(parent.name);
        currentParentUid = parent.parentUid || '/';
      }

      pathParts.unshift('My Vault');

      return {
        folderUid: folder.folderUid,
        name: folder.name,
        parentUid: folder.parentUid || '/',
        folderPath: pathParts.join(' / '),
        source: folder.isDrive
          ? CLI_FOLDER_SOURCE_NESTED_SHARE_FOLDER
          : CLI_FOLDER_SOURCE_LEGACY,
      };
    });

    logger.logDebug(`Resolved paths for ${result.length} folders`);
    return result;
  }

  /**
   * Builds the `createSecret2` options for the currently selected folder.
   *
   * - NSF (Keeper Drive) folder: the record is created directly in that folder.
   * - Classic folder: `folderUid` is the top-level shared folder the selected
   *   folder belongs to, and `subFolderUid` is the selected folder when it is
   *   a subfolder.
   *
   * Reasons when no options can be built:
   * - `not-listed`: nothing is selected, or the selected folder is not listed.
   * - `parent-missing`: a classic folder's parent chain stops at a folder that
   *   is not listed (or loops), so its top-level shared folder is unknown.
   */
  resolveCreateOptions(
    folders: IKsmGetFoldersResponse[]
  ): CreateOptionsResult {
    const selectedUid = this.getCurrentStorage()?.folderUid;
    if (!selectedUid) {
      return { reason: 'not-listed' };
    }

    const folderMap = new Map<string, IKsmGetFoldersResponse>();
    folders.forEach((folder) => folderMap.set(folder.folderUid, folder));

    const selected = folderMap.get(selectedUid);
    if (!selected) {
      return { reason: 'not-listed' };
    }

    if (selected.isDrive) {
      return { options: { folderUid: selected.folderUid } };
    }

    // Walk up to the top-level shared folder (parentUid empty or '/')
    let top = selected;
    const visited = new Set<string>([top.folderUid]);
    while (top.parentUid && top.parentUid !== '/') {
      const parent = folderMap.get(top.parentUid);
      if (!parent || visited.has(parent.folderUid)) {
        return { reason: 'parent-missing' };
      }
      visited.add(parent.folderUid);
      top = parent;
    }

    return {
      options:
        top.folderUid === selected.folderUid
          ? { folderUid: top.folderUid }
          : { folderUid: top.folderUid, subFolderUid: selected.folderUid },
    };
  }
}
