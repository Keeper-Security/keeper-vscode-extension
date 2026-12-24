import { KEEPER_NOTATION_FIELD_TYPES } from '../utils/constants';

export interface IKsmGetSecretsResponse {
  appData: IAppData;
  records: IRecord[];
  expiresOn: string | undefined;
  /**
   * true when the records were loaded folder by folder because the server
   * rejected loading them all at once (record limit), so some may be missing
   */
  partial?: boolean;
}

interface IRecord {
  recordUid: string;
  folderUid: string;
  innerFolderUid?: string;
  data: IRecordData;
  // true for a record in an NSF (Keeper Drive) folder
  isDrive?: boolean;
}

export interface IRecordData {
  custom: IField[];
  fields: IField[];
  notes: string;
  title: string;
  type: string;
}

interface IAppData {
  title: string;
  type: string;
}

export interface IField {
  label: string;
  type: string;
  value: string[] | number[];
}

export interface IRecordQuickPick {
  label: string;
  value: string;
}

export interface IRecordQuickPickWithFieldType extends IRecordQuickPick {
  fieldType: KEEPER_NOTATION_FIELD_TYPES;
}
