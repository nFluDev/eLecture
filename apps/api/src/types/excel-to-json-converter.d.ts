declare module 'excel-to-json-converter' {
  export interface ExcelToJsonOptions {
    sheet?: number | string;
    skipEmptyRows?: boolean;
    skipSampleRows?: boolean;
    sampleFillThreshold?: number;
    dedupe?: boolean;
  }

  export function excelToJson(
    input: string | Buffer | Uint8Array | ArrayBuffer,
    options?: ExcelToJsonOptions,
  ): Array<Record<string, unknown>>;

  export function dedupeRows(
    rows: Array<Record<string, unknown>>,
  ): Array<Record<string, unknown>>;
}
