import { ExtensionContext, Uri, window, workspace } from 'vscode';
import {
  commonInputBoxOptions,
  commonQuickPickOptions,
  StatusBarSpinner,
} from '../utils/helper';
import { logger } from '../utils/logger';
import {
  CreateOptions,
  createSecret2,
  getFolders,
  getSecrets,
  getSecrets2,
  initializeStorage,
  KeyValueStorage,
  localConfigStorage,
} from '@keeper-security/secrets-manager-core';
import { KSM_CONFIG_FILE_NAME, KSM_METHOD_TYPES } from '../utils/constants';
import fs from 'fs';
import { IKsmGetSecretsResponse } from '../types/ksm';
import { IKsmGetFoldersResponse } from '../types';
import { KSM_INFO_MESSAGES } from '../utils/ksm-messages';
import { classifyKsmError, KSM_AUTH_ERROR_PATTERNS } from './ksmErrors';

// Records are loaded at most this many folders at a time above the record limit
const FOLDER_FETCH_CONCURRENCY = 3;

/** Maps `items` with at most `limit` calls of `fn` in flight, keeping order. */
async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index]);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker)
  );
  return results;
}

interface KsmAuthResult {
  authType: KSM_METHOD_TYPES;
  authValue: string;
}

export class KsmService {
  private isInitialized = false;
  /** true when the last `getFolders()` returned classic folders only */
  public nsfListingSkipped = false;
  /** the server's reason when NSF listing was skipped */
  public nsfListingSkippedReason: string | undefined;
  private ksmStorage: KeyValueStorage | null = null;
  private readonly configFileName = KSM_CONFIG_FILE_NAME;

  public constructor(
    readonly context: ExtensionContext,
    private readonly spinner: StatusBarSpinner
  ) {}

  /**
   * Initialize KSM service lazily
   * 1. Check for existing config file
   * 2. If not exists, prompt for authentication
   * 3. If exists, validate configuration
   * 4. If invalid, re-authenticate
   */
  private async lazyInitialize(): Promise<void> {
    if (this.isInitialized) {
      return;
    }

    try {
      logger.logDebug('Initializing KSM Keeper Security Extension');
      this.spinner.show('Initializing KSM Keeper Security Extension...');

      const storeConfigPath = await this.getStoreConfigPath();
      if (!storeConfigPath) {
        return;
      }

      // Check if config file exists
      if (!fs.existsSync(storeConfigPath)) {
        await this.handleInitialAuthentication(storeConfigPath);
      } else {
        await this.handleExistingConfiguration(storeConfigPath);
      }
    } catch (error) {
      logger.logError('Failed to initialize Keeper Security Extension', error);
      this.resetState();
    } finally {
      this.spinner.hide();
    }
  }

  /**
   * Handle initial authentication when no config file exists
   */
  private async handleInitialAuthentication(
    storeConfigPath: string
  ): Promise<void> {
    logger.logDebug('Handling initial authentication');

    const authResult = await this.promptForKsmAuthTypeAndValue();
    if (!authResult) {
      logger.logError('No KSM auth type and value provided');
      return;
    }

    await this.initializeWithAuth(authResult, storeConfigPath);

    logger.logDebug('Initial authentication completed successfully');
  }

  /**
   * Handle existing configuration validation
   */
  private async handleExistingConfiguration(
    storeConfigPath: string
  ): Promise<void> {
    logger.logDebug('Handling existing configuration');

    const storage = localConfigStorage(storeConfigPath);

    if (await this.isConfigurationExpired(storage)) {
      logger.logDebug('Configuration expired, re-authenticating');
      window.showInformationMessage(
        'Keeper Secrets Manager authentication expired. Re-initializing...'
      );

      // Clean up expired config
      this.cleanupConfig(storeConfigPath);

      // Re-authenticate
      const authResult = await this.promptForKsmAuthTypeAndValue();
      if (!authResult) {
        logger.logError(
          'No KSM auth type and value provided for re-authentication'
        );
        return;
      }

      await this.initializeWithAuth(authResult, storeConfigPath);

      logger.logDebug('Re-authentication completed successfully');
    } else {
      // Configuration is valid
      this.ksmStorage = storage;
      this.isInitialized = true;
      logger.logDebug('KSM configuration validated successfully');
    }
  }

  public async handleReAuthentication(storeConfigPath: string): Promise<void> {
    logger.logDebug('Keeper Secrets Manager re-authenticating.');

    const authResult = await this.promptForKsmAuthTypeAndValue();

    if (!authResult) {
      logger.logError('No KSM auth type and value provided');
      return;
    }

    await this.resetState();

    // Clean up config file
    this.cleanupConfig(storeConfigPath);

    await this.initializeWithAuth(authResult, storeConfigPath);
    logger.logDebug('Keeper Secrets Manager re-authenticated successfully.');
    window.showInformationMessage(KSM_INFO_MESSAGES.AUTHENTICATED_WITH_KSM);

  }

  /**
   * Initialize KSM with authentication result
   */
  private async initializeWithAuth(
    authResult: KsmAuthResult,
    storeConfigPath: string
  ): Promise<void> {
    const { authType, authValue } = authResult;

    try {
      switch (authType) {
        case KSM_METHOD_TYPES.ONE_TIME_TOKEN:
          await this.initializeWithOneTimeToken(authValue, storeConfigPath);
          break;
        case KSM_METHOD_TYPES.BASE64:
          await this.initializeWithBase64(authValue, storeConfigPath);
          break;
        case KSM_METHOD_TYPES.JSON_CONFIG:
          await this.initializeWithJsonConfig(authValue, storeConfigPath);
          break;
        default:
          throw new Error(`Unsupported auth type: ${authType}`);
      }

      this.isInitialized = true;
      logger.logDebug('KSM initialized successfully');
    } catch (error) {
      logger.logError(`Failed to initialize with ${authType}`, error);
      throw error;
    }
  }

  /**
   * Initialize with one-time token
   */
  private async initializeWithOneTimeToken(
    token: string,
    storeConfigPath: string
  ): Promise<void> {
    logger.logDebug('Initializing with one-time token');

    const storage = localConfigStorage(storeConfigPath);
    await initializeStorage(storage, token);

    // Verify the storage works
    await getSecrets({ storage });

    this.ksmStorage = storage;

    logger.logDebug('One-time token initialized successfully');
  }

  /**
   * Initialize with base64 config
   */
  private async initializeWithBase64(
    base64Config: string,
    storeConfigPath: string
  ): Promise<void> {
    logger.logDebug('Initializing with base64 config');

    const configJson = Buffer.from(base64Config, 'base64').toString('utf-8');
    // Write config to file
    fs.writeFileSync(storeConfigPath, configJson);

    const storage = localConfigStorage(storeConfigPath);
    await getSecrets({ storage });

    this.ksmStorage = storage;

    logger.logDebug('Base64 config initialized successfully');
  }

  /**
   * Initialize with JSON config file
   */
  private async initializeWithJsonConfig(
    configFilePath: string,
    storeConfigPath: string
  ): Promise<void> {
    logger.logDebug('Initializing with JSON config file');

    if (!fs.existsSync(configFilePath)) {
      throw new Error(`Config file not found: ${configFilePath}`);
    }

    const configJson = fs.readFileSync(configFilePath, 'utf-8');
    fs.writeFileSync(storeConfigPath, configJson);

    const storage = localConfigStorage(configFilePath);
    await getSecrets({ storage });

    this.ksmStorage = storage;

    logger.logDebug('JSON config file initialized successfully');
  }

  /**
   * Check if configuration is expired
   */
  private async isConfigurationExpired(
    storage: KeyValueStorage
  ): Promise<boolean> {
    try {
      await getSecrets({ storage });
      return false;
    } catch (error) {
      const errorMessage = error?.toString() || '';
      return KSM_AUTH_ERROR_PATTERNS.some((pattern) =>
        errorMessage.includes(pattern)
      );
    }
  }

  /**
   * Clean up configuration
   */
  private cleanupConfig(storeConfigPath: string): void {
    try {
      if (fs.existsSync(storeConfigPath)) {
        fs.unlinkSync(storeConfigPath);
        logger.logDebug('Deleted ksm-config.json file');
      }
    } catch (error) {
      logger.logError('Failed to delete config file', error);
    }
  }

  /**
   * Reset service state
   */
  private async resetState(): Promise<void> {
    this.isInitialized = false;
    this.ksmStorage = null;
    logger.logDebug('Keeper Secrets Manager state reset successfully.');
  }

  /**
   * Get store config path
   */
  public async getStoreConfigPath(): Promise<string | undefined> {
    const workspaceFolders = workspace.workspaceFolders;
    if (!workspaceFolders?.length) {
      window.showErrorMessage('No workspace folder open');
      return;
    }

    const workspaceUri = workspaceFolders[0].uri;
    const vscodeDirUri = Uri.joinPath(workspaceUri, '.vscode');
    const vscodeDirPath = vscodeDirUri.fsPath;

    // Ensure .vscode directory exists
    if (!fs.existsSync(vscodeDirPath)) {
      fs.mkdirSync(vscodeDirPath, { recursive: true });
      logger.logDebug('Created .vscode directory');
    }

    const fileUri = Uri.joinPath(vscodeDirUri, this.configFileName);

    return fileUri.fsPath;
  }

  /**
   * Prompt user for KSM authentication type and value
   */
  private async promptForKsmAuthTypeAndValue(): Promise<
    KsmAuthResult | undefined
  > {
    const authType = await window.showQuickPick(
      Object.values(KSM_METHOD_TYPES),
      {
        ...commonQuickPickOptions,
        placeHolder: 'Choose your preferred KSM auth type',
        title: 'Keeper Secrets Manager configuration method',
      }
    );

    if (!authType) {
      return;
    }

    let authValue: string | undefined;

    switch (authType) {
      case KSM_METHOD_TYPES.JSON_CONFIG:
        authValue = await this.promptForConfigFile();
        break;
      case KSM_METHOD_TYPES.ONE_TIME_TOKEN:
      case KSM_METHOD_TYPES.BASE64:
        authValue = await this.promptForAuthValue(authType);
        break;
      default:
        return;
    }

    if (!authValue) {
      return;
    }

    return { authType, authValue };
  }

  /**
   * Prompt for config file selection
   */
  private async promptForConfigFile(): Promise<string | undefined> {
    const selectedFileUri = await window.showOpenDialog({
      canSelectFiles: true,
      canSelectFolders: false,
      canSelectMany: false,
      defaultUri: Uri.file(workspace.workspaceFolders?.[0].uri.fsPath || ''),
      openLabel: 'Select KSM config file',
      filters: {
        'JSON Files': ['json'],
      },
    });

    return selectedFileUri?.[0]?.fsPath;
  }

  /**
   * Prompt for auth value input
   */
  private async promptForAuthValue(
    authType: KSM_METHOD_TYPES
  ): Promise<string | undefined> {
    return await window.showInputBox({
      ...commonInputBoxOptions,
      prompt: `Enter your ${authType} value`,
      placeHolder: `Enter your ${authType} value`,
    });
  }

  // Public API methods

  /**
   * Check if KSM is ready
   */
  public async isKsmReady(): Promise<boolean> {
    if (!this.isInitialized) {
      await this.lazyInitialize();
    }
    return this.isInitialized;
  }

  /**
   * Gets every record shared to the application. Above the server's record
   * limit, loading them all at once is rejected; then records are loaded
   * folder by folder instead: each top-level classic shared folder plus
   * `extraFolderUids` (e.g. the selected NSF folder, which cannot be listed at
   * that size). The result is marked `partial`. Other errors are thrown.
   */
  public async getSecrets(
    extraFolderUids: string[] = []
  ): Promise<IKsmGetSecretsResponse> {
    const options = { storage: this.ksmStorage as KeyValueStorage };
    try {
      return (await getSecrets(options)) as IKsmGetSecretsResponse;
    } catch (error) {
      const { kind, serverMessage } = classifyKsmError(error);
      if (kind !== 'server-rejected') {
        throw error;
      }
      logger.logError(
        `Loading all records was rejected (${serverMessage ?? 'no reason'}); loading records folder by folder`,
        error
      );
      return await this.getSecretsByFolder(options, extraFolderUids, error);
    }
  }

  private async getSecretsByFolder(
    options: { storage: KeyValueStorage },
    extraFolderUids: string[],
    originalError: unknown
  ): Promise<IKsmGetSecretsResponse> {
    const classicFolders = (await getFolders(
      options
    )) as IKsmGetFoldersResponse[];
    const targets = [
      ...new Set([
        ...classicFolders
          .filter((folder) => !folder.parentUid)
          .map((folder) => folder.folderUid),
        ...extraFolderUids,
      ]),
    ];

    const results = await mapWithConcurrency(
      targets,
      FOLDER_FETCH_CONCURRENCY,
      async (folderUid) => {
        try {
          return (await getSecrets2(options, {
            foldersFilter: [folderUid],
          })) as IKsmGetSecretsResponse;
        } catch (error) {
          logger.logError(`Failed to load records of folder ${folderUid}`, error);
          return null;
        }
      }
    );

    const loaded = results.filter(
      (result): result is IKsmGetSecretsResponse => result !== null
    );
    if (loaded.length === 0) {
      throw originalError;
    }

    const records = new Map<string, IKsmGetSecretsResponse['records'][number]>();
    loaded.forEach((result) =>
      result.records.forEach((record) => records.set(record.recordUid, record))
    );
    logger.logDebug(
      `Loaded ${records.size} records from ${loaded.length} of ${targets.length} folders`
    );

    return {
      appData: loaded[0].appData,
      expiresOn: loaded[0].expiresOn,
      records: [...records.values()],
      partial: true,
    };
  }

  public async getSecretByRecordUid(
    recordUid: string
  ): Promise<IKsmGetSecretsResponse> {
    return (await getSecrets(
      {
        storage: this.ksmStorage as KeyValueStorage,
      },
      [recordUid]
    )) as IKsmGetSecretsResponse;
  }

  /**
   * Lists the folders shared to the application, including NSF (Keeper Drive)
   * folders, marked with `isDrive`. Listing NSF folders reads every record the
   * application can access and fails above the server limit (30,000 records).
   * When the server rejects that request, classic folders are listed on their
   * own, as before NSF support, and `nsfListingSkipped` / `nsfListingSkippedReason`
   * are set so the caller can tell the user. Any other error is thrown.
   */
  public async getFolders(): Promise<IKsmGetFoldersResponse[]> {
    const options = { storage: this.ksmStorage as KeyValueStorage };
    this.nsfListingSkipped = false;
    this.nsfListingSkippedReason = undefined;
    try {
      return (await getFolders(options, true)) as IKsmGetFoldersResponse[];
    } catch (error) {
      // Only a request the server rejected (e.g. above the record limit) falls
      // back. Timeouts, network, throttling and auth errors are thrown, so NSF
      // folders are never hidden for a transient failure.
      const { kind, serverMessage } = classifyKsmError(error);
      if (kind !== 'server-rejected') {
        throw error;
      }
      logger.logError(
        'Failed to list NSF folders, falling back to classic folders only',
        error
      );
      const classicFolders = (await getFolders(
        options
      )) as IKsmGetFoldersResponse[];
      this.nsfListingSkipped = true;
      this.nsfListingSkippedReason = serverMessage;
      return classicFolders;
    }
  }

  public async createSecret(
    createOptions: CreateOptions,
    recordData: unknown
  ): Promise<string> {
    return await createSecret2(
      { storage: this.ksmStorage as KeyValueStorage },
      createOptions,
      recordData
    );
  }

  /**
   * Execute KSM command with proper initialization
   */
  public async executeKsmCommand<T>(
    callbackMethod: () => Promise<T>
  ): Promise<T> {
    if (!this.isInitialized) {
      await this.lazyInitialize();
    }

    if (!this.ksmStorage) {
      throw new Error('Keeper Secrets Manager not authenticated');
    }

    logger.logDebug('Executing KSM command:', callbackMethod.name);

    return await callbackMethod();
  }

  /**
   * Dispose resources
   */
  public async dispose(): Promise<void> {
    logger.logDebug('Disposing KSM service');
    await this.resetState();
    logger.logDebug('KSM service disposed');
  }
}

/**
 * Example of Different types of KSM Auth:
 * 
 * 1. One Time Token: For this We need to use initializeStorage
 * 
 *   const oneTimeToken = "US:HnXisFjTGe6TNHW77FubD2low7GxODTpSkvrhnZuQE0";
 *   const storage = localConfigStorage("ksm-config.json");
 *   await initializeStorage(storage, oneTimeToken);
 * 
 *   let recordUid = await getSecrets({ storage }); 
 * 
 * 
 * 2. Base64 string:
 * 
 *   const base64Config = "eyJob3N0bmFtZSI6ImtlZXBlcnNlY3VyaXR5LmNvbSIsImNsaWVudElkIjoicmRrVTVrejdLRkUzVjBXcnEwTTAyYlRGWnQzV0lvUnNFUDlJNkJOdnlGalVXQWZoYXNLN0t4MTd4eXhBQXIrUU91NW1kK3ZnZGQzaW5Xb29RNzNzRWc9PSIsInByaXZhdGVLZXkiOiJNSUdIQWdFQU1CTUdCeXFHU000OUFnRUdDQ3FHU000OUF3RUhCRzB3YXdJQkFRUWdRWjVCL3R5NEFVK2cxZkFjeThyZnJWWXo4M0JqWFU2aW9MUjBabk9qd3UyaFJBTkNBQVRUbTlGMTM1RjdJVnE5a085YjFJeEJIK2NaQi9FTFdFUk9LNlU3NnVIOWZYQTdkWmxrRmp0cVhWZkN0YXhaNHRyV0RVTnlaSDVzNFIyNFhvbFF5dmVBIiwic2VydmVyUHVibGljS2V5SWQiOiIxMCIsImFwcEtleSI6InZZeGtDcVZnOWdVbzFHdzVidFNnRjFVRmN4NllFYklQTUpQYk9odDJNVTQ9IiwiYXBwT3duZXJQdWJsaWNLZXkiOiJCQ2MwcGI2QjFqeGhtaXhxWWI1Tk12S21xQjJTWFptUXJlZnE2aVlRUHB6Y0FLQnhtYzQ1U2hjTHJJZXlyaUFpTEdVaFZYT2JvOWFCQkh5TEVJMCs4NGs9In0=";
 *   const config = Buffer.from(base64Config, "base64").toString("utf-8");
 *   const storage = inMemoryStorage(JSON.parse(config));

 *   let recordUid = await getSecrets({ storage });
 * 
 * 3. Config File Path:
 * 
 *   const storage = localConfigStorage("ksm-config.json");
 *   let recordUid = await getSecrets({ storage }); 
 * 
 * 
 */
