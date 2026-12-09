import { ExtensionContext } from 'vscode';
import { BaseStorageManager } from './baseStorageManager';
import { KsmService } from '../../services/ksm';
import { StatusBarSpinner } from '../../utils/helper';
import { IFolder, IKsmGetFoldersResponse } from '../../types';
import { logger } from '../../utils/logger';
import { CreateOptions } from '@keeper-security/secrets-manager-core';
import {
  CLI_FOLDER_SOURCE_LEGACY,
  CLI_FOLDER_SOURCE_NESTED_SHARE_FOLDER,
} from '../../utils/constants';

export class KsmStorageManager extends BaseStorageManager {
  constructor(
    context: ExtensionContext,
    spinner: StatusBarSpinner,
    private ksmService: KsmService
  ) {
    super(context, spinner);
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
    const folders = await this.ksmService.executeKsmCommand(() =>
      this.ksmService.getFolders()
    );

    logger.logDebug(`Retrieved ${folders.length} folders from vault`);

    const foldersWithPaths = this.resolveFolderPaths(folders);

    return {
      availableFolders: foldersWithPaths,
      rootFolder: foldersWithPaths[0],
    };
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
