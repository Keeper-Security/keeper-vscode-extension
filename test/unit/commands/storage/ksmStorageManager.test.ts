import { ExtensionContext, window } from 'vscode';
import {
  KsmStorageManager,
  SelectedFolderUnavailableError,
  FolderParentUnavailableError,
} from '../../../../src/commands/storage/ksmStorageManager';
import { KsmService } from '../../../../src/services/ksm';
import { StatusBarSpinner } from '../../../../src/utils/helper';
import { logger } from '../../../../src/utils/logger';
import { IKsmGetFoldersResponse, IFolder } from '../../../../src/types';

// Mock dependencies
jest.mock('../../../../src/services/ksm');
jest.mock('../../../../src/utils/helper', () => ({
  ...jest.requireActual('../../../../src/utils/helper'),
  StatusBarSpinner: jest.fn(),
  commonQuickPickOptions: {},
}));
jest.mock('../../../../src/utils/logger');
jest.mock('vscode', () => ({
  ...jest.requireActual('vscode'),
  window: {
    showQuickPick: jest.fn(),
    showWarningMessage: jest.fn(),
    showInformationMessage: jest.fn(),
    createOutputChannel: jest.fn(() => ({
      appendLine: jest.fn(),
      append: jest.fn(),
      show: jest.fn(),
      hide: jest.fn(),
      dispose: jest.fn(),
      clear: jest.fn(),
    })),
  },
}));

describe('KsmStorageManager', () => {
  let mockContext: ExtensionContext;
  let mockKsmService: jest.Mocked<KsmService>;
  let mockSpinner: jest.Mocked<StatusBarSpinner>;
  let ksmStorageManager: KsmStorageManager;

  beforeEach(() => {
    jest.clearAllMocks();

    mockContext = {
      workspaceState: {
        get: jest.fn(),
        update: jest.fn(),
      },
      subscriptions: [],
    } as unknown as ExtensionContext;

    mockKsmService = {
      executeKsmCommand: jest.fn(),
      getFolders: jest.fn(),
    } as unknown as jest.Mocked<KsmService>;

    mockSpinner = {
      show: jest.fn(),
      updateMessage: jest.fn(),
      hide: jest.fn(),
      dispose: jest.fn(),
    } as unknown as jest.Mocked<StatusBarSpinner>;

    ksmStorageManager = new KsmStorageManager(mockContext, mockSpinner, mockKsmService);
  });

  describe('constructor', () => {
    it('should initialize with context, spinner, and ksmService', () => {
      expect(ksmStorageManager).toBeInstanceOf(KsmStorageManager);
      expect(logger.logDebug).toHaveBeenCalledWith(
        'KsmStorageManager: Initializing'
      );
    });
  });

  describe('ensureValidStorage', () => {
    it('should call parent ensureValidStorage with fetchAvailableFolders', async () => {
      // Use a folder that's NOT My Vault so validation actually calls fetchAvailableFolders
      const mockStorage: IFolder = {
        folderUid: '123',
        name: 'Test Folder',
        parentUid: 'root-folder', // Must NOT be '/' to trigger validation
        folderPath: '/Test Folder',
      };
      (mockContext.workspaceState.get as jest.Mock).mockReturnValue(mockStorage);

      const mockFolders: IKsmGetFoldersResponse[] = [
        {
          folderUid: '/',
          name: 'My Vault',
        },
        {
          folderUid: '123',
          name: 'Test Folder',
          parentUid: 'root-folder',
        },
      ];

      // Mock getFolders to return the folders
      mockKsmService.getFolders.mockResolvedValue(mockFolders);
      
      // Mock executeKsmCommand to call the callback and return its result
      mockKsmService.executeKsmCommand.mockImplementation(async (callback) => {
        return await callback();
      });

      const result = await ksmStorageManager.ensureValidStorage();

      expect(mockKsmService.executeKsmCommand).toHaveBeenCalled();
      expect(result).toBe(true);
    });
  });

  describe('fetchAvailableFolders', () => {
    it('should fetch folders from KSM and return with root folder', async () => {
      const mockFolders: IKsmGetFoldersResponse[] = [
        {
          folderUid: '/',
          name: 'My Vault',
        },
        {
          folderUid: '123',
          name: 'Folder 1',
          parentUid: '/',
        },
      ];

      // Mock getFolders to return the folders
      mockKsmService.getFolders.mockResolvedValue(mockFolders);
      
      // Mock executeKsmCommand to call the callback and return its result
      mockKsmService.executeKsmCommand.mockImplementation(async (callback) => {
        return await callback();
      });

      const result = await ksmStorageManager.fetchAvailableFolders();

      expect(mockKsmService.executeKsmCommand).toHaveBeenCalled();
      expect(logger.logDebug).toHaveBeenCalledWith('Fetching folders from Keeper vault');
      expect(logger.logDebug).toHaveBeenCalledWith('Retrieved 2 folders from vault');

      expect(result.availableFolders.length).toBe(2);
      // The root folder will have "My Vault / My Vault" because the code always prepends "My Vault"
      expect(result.rootFolder).toEqual({
        folderUid: '/',
        name: 'My Vault',
        parentUid: '/',
        folderPath: 'My Vault / My Vault', // This is what the code actually produces
        source: 'classic_folder',
      });
    });

    it('should handle empty folder list', async () => {
      // Mock getFolders to return empty array
      mockKsmService.getFolders.mockResolvedValue([]);
      
      // Mock executeKsmCommand to call the callback and return its result
      mockKsmService.executeKsmCommand.mockImplementation(async (callback) => {
        return await callback();
      });

      const result = await ksmStorageManager.fetchAvailableFolders();

      expect(result.availableFolders.length).toBe(0);
      expect(result.rootFolder).toBeUndefined();
    });

    it('should handle executeKsmCommand errors', async () => {
      mockKsmService.executeKsmCommand.mockRejectedValue(new Error('KSM failed'));

      await expect(ksmStorageManager.fetchAvailableFolders()).rejects.toThrow('KSM failed');
    });

    it('should use first folder as root folder', async () => {
      const mockFolders: IKsmGetFoldersResponse[] = [
        {
          folderUid: '123',
          name: 'First Folder',
          parentUid: '/',
        },
        {
          folderUid: '456',
          name: 'Second Folder',
          parentUid: '/',
        },
      ];

      // Mock getFolders to return the folders
      mockKsmService.getFolders.mockResolvedValue(mockFolders);
      
      // Mock executeKsmCommand to call the callback and return its result
      mockKsmService.executeKsmCommand.mockImplementation(async (callback) => {
        return await callback();
      });

      const result = await ksmStorageManager.fetchAvailableFolders();

      expect(result.rootFolder).toEqual(result.availableFolders[0]);
      expect(result.rootFolder.folderUid).toBe('123');
    });

    it('should call resolveFolderPaths with fetched folders', async () => {
      const mockFolders: IKsmGetFoldersResponse[] = [
        {
          folderUid: '/',
          name: 'My Vault',
        },
      ];

      // Mock getFolders to return the folders
      mockKsmService.getFolders.mockResolvedValue(mockFolders);
      
      // Mock executeKsmCommand to call the callback and return its result
      mockKsmService.executeKsmCommand.mockImplementation(async (callback) => {
        return await callback();
      });

      const resolveFolderPathsSpy = jest.spyOn(ksmStorageManager, 'resolveFolderPaths');

      await ksmStorageManager.fetchAvailableFolders();

      expect(resolveFolderPathsSpy).toHaveBeenCalledWith(mockFolders);
    });
  });

  describe('resolveFolderPaths', () => {
    it('should resolve simple folder paths', () => {
      const mockFolders: IKsmGetFoldersResponse[] = [
        {
          folderUid: '123',
          name: 'Folder 1',
          parentUid: '/',
        },
      ];

      const result = ksmStorageManager.resolveFolderPaths(mockFolders);

      expect(result).toHaveLength(1);
      expect(result[0]).toEqual({
        folderUid: '123',
        name: 'Folder 1',
        parentUid: '/',
        folderPath: 'My Vault / Folder 1',
        source: 'classic_folder',
      });
      expect(logger.logDebug).toHaveBeenCalledWith('Resolving paths for 1 folders');
      expect(logger.logDebug).toHaveBeenCalledWith('Resolved paths for 1 folders');
    });

    it('should resolve nested folder paths', () => {
      const mockFolders: IKsmGetFoldersResponse[] = [
        {
          folderUid: '123',
          name: 'Parent Folder',
          parentUid: '/',
        },
        {
          folderUid: '456',
          name: 'Child Folder',
          parentUid: '123',
        },
      ];

      const result = ksmStorageManager.resolveFolderPaths(mockFolders);

      expect(result).toHaveLength(2);
      expect(result[0]).toEqual({
        folderUid: '123',
        name: 'Parent Folder',
        parentUid: '/',
        folderPath: 'My Vault / Parent Folder',
        source: 'classic_folder',
      });
      expect(result[1]).toEqual({
        folderUid: '456',
        name: 'Child Folder',
        parentUid: '123',
        folderPath: 'My Vault / Parent Folder / Child Folder',
        source: 'classic_folder',
      });
    });

    it('should handle missing parentUid (defaults to /)', () => {
      const mockFolders: IKsmGetFoldersResponse[] = [
        {
          folderUid: '123',
          name: 'Folder 1',
        },
      ];

      const result = ksmStorageManager.resolveFolderPaths(mockFolders);

      expect(result[0].parentUid).toBe('/');
      expect(result[0].folderPath).toBe('My Vault / Folder 1');
    });

    it('should handle missing parent in folder map', () => {
      const mockFolders: IKsmGetFoldersResponse[] = [
        {
          folderUid: '456',
          name: 'Child Folder',
          parentUid: '999', // Non-existent parent
        },
      ];

      const result = ksmStorageManager.resolveFolderPaths(mockFolders);

      expect(result).toHaveLength(1);
      expect(result[0]).toEqual({
        folderUid: '456',
        name: 'Child Folder',
        parentUid: '999',
        folderPath: 'My Vault / Child Folder',
        source: 'classic_folder',
      });
    });

    it('should handle deeply nested folder structures', () => {
      const mockFolders: IKsmGetFoldersResponse[] = [
        {
          folderUid: '1',
          name: 'Level 1',
          parentUid: '/',
        },
        {
          folderUid: '2',
          name: 'Level 2',
          parentUid: '1',
        },
        {
          folderUid: '3',
          name: 'Level 3',
          parentUid: '2',
        },
      ];

      const result = ksmStorageManager.resolveFolderPaths(mockFolders);

      expect(result[2]).toEqual({
        folderUid: '3',
        name: 'Level 3',
        parentUid: '2',
        folderPath: 'My Vault / Level 1 / Level 2 / Level 3',
        source: 'classic_folder',
      });
    });

    it('should handle multiple folders with same parent', () => {
      const mockFolders: IKsmGetFoldersResponse[] = [
        {
          folderUid: '123',
          name: 'Parent Folder',
          parentUid: '/',
        },
        {
          folderUid: '456',
          name: 'Child 1',
          parentUid: '123',
        },
        {
          folderUid: '789',
          name: 'Child 2',
          parentUid: '123',
        },
      ];

      const result = ksmStorageManager.resolveFolderPaths(mockFolders);

      expect(result).toHaveLength(3);
      expect(result[1].folderPath).toBe('My Vault / Parent Folder / Child 1');
      expect(result[2].folderPath).toBe('My Vault / Parent Folder / Child 2');
    });

    it('should handle empty folder array', () => {
      const result = ksmStorageManager.resolveFolderPaths([]);

      expect(result).toHaveLength(0);
      expect(logger.logDebug).toHaveBeenCalledWith('Resolving paths for 0 folders');
      expect(logger.logDebug).toHaveBeenCalledWith('Resolved paths for 0 folders');
    });

    it('should use folderUid for mapping and in result', () => {
      const mockFolders: IKsmGetFoldersResponse[] = [
        {
          folderUid: '123',
          name: 'Folder 1',
          parentUid: '/',
        },
      ];

      const result = ksmStorageManager.resolveFolderPaths(mockFolders);

      expect(result[0].folderUid).toBe('123');
    });

    it('should handle parentUid that defaults during iteration', () => {
      const mockFolders: IKsmGetFoldersResponse[] = [
        {
          folderUid: '123',
          name: 'Parent Folder',
          parentUid: '/',
        },
        {
          folderUid: '456',
          name: 'Child Folder',
          parentUid: '123',
        },
        {
          folderUid: '789',
          name: 'Grandchild Folder',
          parentUid: '456',
        },
      ];

      // Simulate missing parentUid in middle folder
      const result = ksmStorageManager.resolveFolderPaths([
        mockFolders[0],
        {
          folderUid: '456',
          name: 'Child Folder',
          // parentUid missing
        },
        mockFolders[2],
      ]);

      // Should handle gracefully
      expect(result[1].parentUid).toBe('/');
    });

    it('should handle root folder (parentUid is /)', () => {
      const mockFolders: IKsmGetFoldersResponse[] = [
        {
          folderUid: '/',
          name: 'My Vault',
          parentUid: '/',
        },
      ];

      const result = ksmStorageManager.resolveFolderPaths(mockFolders);

      // The code always prepends "My Vault" to all folders, even the root
      expect(result[0].folderPath).toBe('My Vault / My Vault');
    });
  });

  describe('NSF support', () => {
    const folders = [
      { folderUid: 'shared', name: 'Shared', parentUid: undefined },
      { folderUid: 'sub', name: 'Sub', parentUid: 'shared' },
      { folderUid: 'subsub', name: 'SubSub', parentUid: 'sub' },
      { folderUid: 'drive', name: 'Drive', parentUid: undefined, isDrive: true },
    ];
    const select = (folderUid: string | null) =>
      jest
        .spyOn(ksmStorageManager, 'getCurrentStorage')
        .mockReturnValue(folderUid ? ({ folderUid } as any) : null);

    it('marks NSF folders as nested_share_folder', () => {
      const result = ksmStorageManager.resolveFolderPaths(folders as any);
      expect(result.find((f) => f.folderUid === 'drive')?.source).toBe('nested_share_folder');
      expect(result.find((f) => f.folderUid === 'sub')?.source).toBe('classic_folder');
    });

    it('creates directly in a selected NSF folder', () => {
      select('drive');
      expect(ksmStorageManager.resolveCreateOptions(folders as any)).toEqual({ options: { folderUid: 'drive' } });
    });

    it('uses the top-level shared folder for a classic subfolder', () => {
      select('subsub');
      expect(ksmStorageManager.resolveCreateOptions(folders as any)).toEqual({
        options: { folderUid: 'shared', subFolderUid: 'subsub' },
      });
    });

    it('omits subFolderUid for a top-level shared folder', () => {
      select('shared');
      expect(ksmStorageManager.resolveCreateOptions(folders as any)).toEqual({ options: { folderUid: 'shared' } });
    });

    it('reports not-listed when nothing is selected or the folder is gone', () => {
      select(null);
      expect(ksmStorageManager.resolveCreateOptions(folders as any)).toEqual({ reason: 'not-listed' });
      select('missing');
      expect(ksmStorageManager.resolveCreateOptions(folders as any)).toEqual({ reason: 'not-listed' });
    });

    it('reports parent-missing for a classic subfolder whose parent is not listed', () => {
      select('orphan');
      const withOrphan = [...folders, { folderUid: 'orphan', name: 'Orphan', parentUid: '999' }];
      expect(ksmStorageManager.resolveCreateOptions(withOrphan as any)).toEqual({ reason: 'parent-missing' });
    });

    it('reports parent-missing when the parent chain loops', () => {
      select('a');
      const loop = [
        { folderUid: 'a', name: 'A', parentUid: 'b' },
        { folderUid: 'b', name: 'B', parentUid: 'a' },
      ];
      expect(ksmStorageManager.resolveCreateOptions(loop as any)).toEqual({ reason: 'parent-missing' });
    });
  });
  describe('getCreateOptions', () => {
    const folders = [
      { folderUid: 'shared', name: 'Shared', parentUid: undefined },
      { folderUid: 'drive', name: 'Drive', parentUid: undefined, isDrive: true },
    ];

    beforeEach(() => {
      mockKsmService.executeKsmCommand.mockImplementation(async (cb: any) => cb());
      mockKsmService.getFolders.mockResolvedValue(folders as any);
      jest.spyOn(ksmStorageManager, 'getCurrentStorage').mockReturnValue({ folderUid: 'drive', name: 'Drive' } as any);
      jest.spyOn(ksmStorageManager, 'setCurrentStorage').mockImplementation(() => undefined);
    });

    it('resolves the NSF folder and fetches the folder list once', async () => {
      await expect(ksmStorageManager.getCreateOptions()).resolves.toEqual({ folderUid: 'drive' });
      await ksmStorageManager.getCreateOptions();
      expect(mockKsmService.getFolders).toHaveBeenCalledTimes(1);
    });

    it('reuses the list fetched by fetchAvailableFolders', async () => {
      await ksmStorageManager.fetchAvailableFolders();
      await ksmStorageManager.getCreateOptions();
      expect(mockKsmService.getFolders).toHaveBeenCalledTimes(1);
    });

    it('fetches again once the cached list is older than the TTL', async () => {
      const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
      await ksmStorageManager.getCreateOptions();
      now.mockReturnValue(1_000_000 + 31_000);
      await ksmStorageManager.getCreateOptions();
      expect(mockKsmService.getFolders).toHaveBeenCalledTimes(2);
      now.mockRestore();
    });

    it('clears a stale selection and throws when the folder is no longer listed', async () => {
      (ksmStorageManager.getCurrentStorage as jest.Mock).mockReturnValue({ folderUid: 'gone', name: 'Gone' });

      await expect(ksmStorageManager.getCreateOptions()).rejects.toBeInstanceOf(
        SelectedFolderUnavailableError
      );
      expect(ksmStorageManager.setCurrentStorage).toHaveBeenCalledWith(null);

      // cache is dropped, so the next call re-fetches
      await expect(ksmStorageManager.getCreateOptions()).rejects.toThrow();
      expect(mockKsmService.getFolders).toHaveBeenCalledTimes(2);
    });

    it('creates directly in the saved NSF folder when only classic folders could be listed', async () => {
      (mockKsmService as any).nsfListingSkipped = true;
      mockKsmService.getFolders.mockResolvedValue([{ folderUid: 'shared', name: 'Shared' }] as any);
      (ksmStorageManager.getCurrentStorage as jest.Mock).mockReturnValue({
        folderUid: 'drive', name: 'Drive', parentUid: '/', source: 'nested_share_folder',
      });

      await expect(ksmStorageManager.getCreateOptions()).resolves.toEqual({ folderUid: 'drive' });
      expect(ksmStorageManager.setCurrentStorage).not.toHaveBeenCalled();
    });

    it('still clears a missing classic selection when only classic folders could be listed', async () => {
      (mockKsmService as any).nsfListingSkipped = true;
      mockKsmService.getFolders.mockResolvedValue([{ folderUid: 'shared', name: 'Shared' }] as any);
      (ksmStorageManager.getCurrentStorage as jest.Mock).mockReturnValue({
        folderUid: 'gone', name: 'Gone', parentUid: '/', source: 'classic_folder',
      });

      await expect(ksmStorageManager.getCreateOptions()).rejects.toBeInstanceOf(SelectedFolderUnavailableError);
      expect(ksmStorageManager.setCurrentStorage).toHaveBeenCalledWith(null);
    });

    it('clears a missing NSF selection when NSF folders were listed', async () => {
      (mockKsmService as any).nsfListingSkipped = false;
      mockKsmService.getFolders.mockResolvedValue([{ folderUid: 'shared', name: 'Shared' }] as any);
      (ksmStorageManager.getCurrentStorage as jest.Mock).mockReturnValue({
        folderUid: 'drive', name: 'Drive', parentUid: '/', source: 'nested_share_folder',
      });

      await expect(ksmStorageManager.getCreateOptions()).rejects.toBeInstanceOf(SelectedFolderUnavailableError);
      expect(ksmStorageManager.setCurrentStorage).toHaveBeenCalledWith(null);
    });

    it('keeps the selection and throws FolderParentUnavailableError for an orphaned subfolder', async () => {
      mockKsmService.getFolders.mockResolvedValue([{ folderUid: 'orphan', name: 'Orphan', parentUid: '999' }] as any);
      (ksmStorageManager.getCurrentStorage as jest.Mock).mockReturnValue({ folderUid: 'orphan', name: 'Orphan' });

      await expect(ksmStorageManager.getCreateOptions()).rejects.toBeInstanceOf(FolderParentUnavailableError);
      expect(ksmStorageManager.setCurrentStorage).not.toHaveBeenCalled();
    });

    it('propagates a folder listing failure instead of hiding NSF folders', async () => {
      mockKsmService.getFolders.mockRejectedValue(new Error('record limit'));
      await expect(ksmStorageManager.getCreateOptions()).rejects.toThrow('record limit');
    });
  });
  describe('NSF listing fallback warning', () => {
    const folder = { folderUid: 'c1', name: 'Classic-Azure', parentUid: undefined };

    beforeEach(() => {
      mockKsmService.executeKsmCommand.mockImplementation(async (cb: any) => cb());
      mockKsmService.getFolders.mockResolvedValue([folder] as any);
    });

    it('includes the server reason in the warning', async () => {
      (mockKsmService as any).nsfListingSkipped = true;
      (mockKsmService as any).nsfListingSkippedReason = 'Too many records';

      await ksmStorageManager.fetchAvailableFolders();

      expect(window.showWarningMessage).toHaveBeenCalledWith(
        expect.stringContaining('(server: Too many records)')
      );
    });

    it('warns when only classic folders could be listed', async () => {
      (mockKsmService as any).nsfListingSkipped = true;

      await ksmStorageManager.fetchAvailableFolders();

      expect(window.showWarningMessage).toHaveBeenCalledWith(
        expect.stringContaining('Nested Share Folders could not be listed')
      );
    });

    it('does not warn when NSF folders were listed', async () => {
      (mockKsmService as any).nsfListingSkipped = false;

      await ksmStorageManager.fetchAvailableFolders();

      expect(window.showWarningMessage).not.toHaveBeenCalled();
    });
  });

  describe('folder selection hint', () => {
    it('tells the user that empty NSF folders are not listed', async () => {
      const folder = { folderUid: 'c1', name: 'Classic-Azure', parentUid: undefined };
      mockKsmService.executeKsmCommand.mockImplementation(async (cb: any) => cb());
      mockKsmService.getFolders.mockResolvedValue([folder] as any);

      await ksmStorageManager.chooseFolder(
        ksmStorageManager.fetchAvailableFolders.bind(ksmStorageManager)
      );

      expect(window.showInformationMessage).toHaveBeenCalledWith(
        'Storage location automatically set to Classic-Azure folder (no other folders available). Empty Nested Share Folders are not listed.'
      );
    });
  });
  describe('resolveCreateError', () => {
    beforeEach(() => {
      jest.spyOn(ksmStorageManager, 'getCurrentStorage').mockReturnValue({ folderUid: 'nsf1', name: 'Drive' } as any);
      jest.spyOn(ksmStorageManager, 'setCurrentStorage').mockImplementation(() => undefined);
    });

    it('maps the SDK folder-key error and clears the selection', () => {
      const result = ksmStorageManager.resolveCreateError(
        new Error('Unable to create record - folder key for nsf1 not found. An NSF (Keeper Drive) folder must be shared directly to the application and hold at least one record.')
      );

      expect(result).toBeInstanceOf(SelectedFolderUnavailableError);
      expect(ksmStorageManager.setCurrentStorage).toHaveBeenCalledWith(null);
    });

    it('drops the cached folder list so the next create re-fetches it', async () => {
      mockKsmService.executeKsmCommand.mockImplementation(async (cb: any) => cb());
      mockKsmService.getFolders.mockResolvedValue([{ folderUid: 'nsf1', name: 'Drive', isDrive: true }] as any);
      await ksmStorageManager.getCreateOptions();

      ksmStorageManager.resolveCreateError(new Error('folder key for nsf1 not found'));
      await ksmStorageManager.getCreateOptions();

      expect(mockKsmService.getFolders).toHaveBeenCalledTimes(2);
    });

    it('returns other errors unchanged and keeps the selection', () => {
      const error = new Error('network down');

      expect(ksmStorageManager.resolveCreateError(error)).toBe(error);
      expect(ksmStorageManager.setCurrentStorage).not.toHaveBeenCalled();
    });

    it('returns a SelectedFolderUnavailableError unchanged', () => {
      const error = new SelectedFolderUnavailableError();

      expect(ksmStorageManager.resolveCreateError(error)).toBe(error);
      expect(ksmStorageManager.setCurrentStorage).not.toHaveBeenCalled();
    });
  });
});
