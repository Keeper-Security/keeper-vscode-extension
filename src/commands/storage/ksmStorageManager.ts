import { ExtensionContext } from 'vscode';
import { BaseStorageManager } from './baseStorageManager';
import { KsmService } from '../../services/ksm';
import { StatusBarSpinner } from '../../utils/helper';
import { IFolder, IKsmGetFoldersResponse } from '../../types';
import { logger } from '../../utils/logger';
import {
  KSM_ERROR_MESSAGES,
  KSM_INFO_MESSAGES,
} from '../../utils/ksm-messages';
import { CreateOptions } from '@keeper-security/secrets-manager-core';
import {
  CLI_FOLDER_SOURCE_LEGACY,
  CLI_FOLDER_SOURCE_NESTED_SHARE_FOLDER,
} from '../../utils/constants';

/**
 * Thrown when the folder chosen with "Choose Folder" is no longer shared to
 * the application. The saved selection is cleared before this is thrown, so
 * the next command prompts for a folder again.
 */
export class SelectedFolderUnavailableError extends Error {
  constructor() {
    super(KSM_ERROR_MESSAGES.SELECTED_FOLDER_UNAVAILABLE);
    this.name = 'SelectedFolderUnavailableError';
  }
}

// Listing NSF folders downloads every accessible record, so a folder list is
// reused briefly instead of being fetched again for every command step.
const FOLDERS_CACHE_TTL_MS = 30_000;

export class KsmStorageManager extends BaseStorageManager {
  private foldersCache: {
    folders: IKsmGetFoldersResponse[];
    fetchedAt: number;
  } | null = null;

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
    const folders = await this.loadFolders();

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
  private async loadFolders(): Promise<IKsmGetFoldersResponse[]> {
    const folders = await this.ksmService.executeKsmCommand(() =>
      this.ksmService.getFolders()
    );
    this.foldersCache = { folders, fetchedAt: Date.now() };
    return folders;
  }

  /**
   * Returns the `createSecret2` options for the selected folder, reusing the
   * folder list fetched moments ago when there is one. If the selected folder
   * is no longer listed, the stale selection is cleared and an error is thrown
   * so the next run prompts for a folder again.
   */
  async getCreateOptions(): Promise<CreateOptions> {
    const cache = this.foldersCache;
    const folders =
      cache && Date.now() - cache.fetchedAt < FOLDERS_CACHE_TTL_MS
        ? cache.folders
        : await this.loadFolders();

    const createOptions = this.resolveCreateOptions(folders);
    if (!createOptions) {
      logger.logError(
        `Selected folder is not available to this application: ${this.getCurrentStorage()?.name ?? 'none'}`
      );
      this.foldersCache = null;
      this.setCurrentStorage(null);
      throw new SelectedFolderUnavailableError();
    }
    return createOptions;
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
   * Returns `undefined` when no folder is selected or it is no longer listed.
   */
  resolveCreateOptions(
    folders: IKsmGetFoldersResponse[]
  ): CreateOptions | undefined {
    const selectedUid = this.getCurrentStorage()?.folderUid;
    if (!selectedUid) {
      return undefined;
    }

    const folderMap = new Map<string, IKsmGetFoldersResponse>();
    folders.forEach((folder) => folderMap.set(folder.folderUid, folder));

    const selected = folderMap.get(selectedUid);
    if (!selected) {
      return undefined;
    }

    if (selected.isDrive) {
      return { folderUid: selected.folderUid };
    }

    // Walk up to the top-level shared folder (guarding against cycles)
    let top = selected;
    const visited = new Set<string>([top.folderUid]);
    while (top.parentUid && top.parentUid !== '/') {
      const parent = folderMap.get(top.parentUid);
      if (!parent || visited.has(parent.folderUid)) {
        break;
      }
      visited.add(parent.folderUid);
      top = parent;
    }

    return top.folderUid === selected.folderUid
      ? { folderUid: top.folderUid }
      : { folderUid: top.folderUid, subFolderUid: selected.folderUid };
  }
}
