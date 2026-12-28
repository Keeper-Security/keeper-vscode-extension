export const KSM_INFO_MESSAGES = {
  AUTHENTICATING_WITH_KSM: 'Authenticating with Keeper Secrets Manager...',
  AUTHENTICATED_WITH_KSM: 'Keeper Secrets Manager authenticated successfully with new shared folder.',
  SAVING_SECRET: 'Saving secret to keeper vault...',
  GENERATING_PASSWORD: 'Generating password...',
  RETRIEVING_SECRETS: 'Retrieving secrets...',
  RETRIEVING_FOLDERS: 'Retrieving folders...',
  RETRIEVING_SECRET_DETAILS: 'Retrieving secret details...',
  NO_RECORD_DATA_FOUND_FOR_RECORD_UID: 'No record data found for record UID',
  EMPTY_NSF_FOLDER_HINT: 'Empty Nested Share Folders are not listed.',
  NO_FIELDS_TO_SHOW: 'No renderable fields. Field list is empty or only contains object-type values that were excluded from display.',
} as const;

export const KSM_SUCCESS_MESSAGES = {
  NO_RECORDS_FOUND: 'No records found in vault. Please create a new record first.',
} as const;

export const KSM_WARNING_MESSAGES = {
  NSF_FOLDERS_UNAVAILABLE: (reason?: string): string =>
    `Nested Share Folders could not be listed, so only classic folders are shown${reason ? ` (server: ${reason})` : ''}. This happens when more than 30,000 records are shared to this application.`,
  RECORDS_LOADED_BY_FOLDER:
    'This application has too many records to load at once, so records were loaded folder by folder. Records in Nested Share Folders other than the selected folder are not shown.',
} as const;

export const KSM_ERROR_MESSAGES = {
  SELECTED_FOLDER_UNAVAILABLE:
    'The selected folder is no longer available to this application. Please choose a folder and try again.',
  SELECTED_FOLDER_PARENT_UNAVAILABLE:
    'The shared folder that contains the selected folder is not available to this application. Check that it is shared to the application with Can Edit permission.',
  MULTILINE_VALUE_NOT_SUPPORTED:
    'Only single-line values can be saved. The selected text contains line breaks or other control characters.',
  NO_VALUE_FOUND_TO_SAVE: 'Please make a text selection to save its value in the keeper vault.',
  FAILED_TO_CREATE_KEEPER_REFERENCE: 'Failed to create keeper reference for secret',
  FAILED_TO_GET_VALUE: 'Failed to get value from Keeper Secrets Manager',
  FAILED_TO_RUN_SECURELY: 'Failed to execute command with secrets injected',
  FAILED_TO_AUTHENTICATE: 'Failed to authenticate with Keeper Secrets Manager',
  FAILED_TO_GENERATE_PASSWORD: 'Failed to generate password',
  FAILED_TO_CHOOSE_FOLDER: 'Failed to choose folder',
  FAILED_TO_SAVE_SECRET: 'Failed to save secret',
  FAILED_TO_SWITCH_TO_CLI: 'Failed to switch to CLI mode',
} as const;

export const KSM_LOGGER_DEBUG_MESSAGES = {
  MULTILINE_VALUE_NOT_SUPPORTED: 'Selected value has line breaks or control characters; only single-line values can be saved',
  USER_CANCELLED_RECORD_SELECTION: 'User cancelled while selecting record',
  USER_CANCELLED_FIELD_SELECTION: 'User cancelled while selecting field',
  USER_SELECTED_RECORD: 'User selected record with UID',
  NO_RECORDS_FOUND: 'No records found',
  NO_RECORD_DATA_FOUND_FOR_RECORD_UID: 'No record data found for record UID',
  USER_CANCELLED_RECORD_NAME_INPUT: 'User cancelled while entering record name',
  NO_FOLDERS_FOUND: 'No folders found',
  ENSURING_VALID_STORAGE: 'Ensuring valid storage',
} as const;

export const KSM_LOGGER_ERROR_MESSAGES = {
  KSM_NOT_READY: 'Keeper Secrets Manager is not ready',
  FAILED_TO_CREATE_KEEPER_REFERENCE: 'Failed to create keeper reference for secret',
  SOMETHING_WENT_WRONG: 'Something went wrong',
} as const;