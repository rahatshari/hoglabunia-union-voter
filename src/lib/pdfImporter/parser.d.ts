export interface PdfVoterMeta {
  district: string;
  upazila: string;
  union: string;
  ward: string;
  postOffice: string;
  postCode: string;
  voterArea: string;
  voterAreaCode: string;
  pollingCenter: string;
  gender: string;
  publishDate: string;
  fileName: string;
}

export interface ParsedPdfBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ParsedPdfVoter {
  serial: string;
  name: string;
  voterNo: string;
  father: string;
  mother: string;
  profession: string;
  dob: string;
  address: string;
  gender: string;
  isMigrated: boolean;
  status: string;
  pageNum: number;
  fileId: string;
  fileName?: string;
  pdfBox?: ParsedPdfBox | null;
  meta?: PdfVoterMeta;
}

export interface ParsedPdfResult {
  fileId: string;
  fileName: string;
  numPages: number;
  meta: PdfVoterMeta;
  voters: ParsedPdfVoter[];
}

export function extractMetadata(allPageLines: string[][], fileName: string): PdfVoterMeta;
export function parseVotersFromPageLines(
  lines: string[],
  pageNum: number,
  fileMeta: PdfVoterMeta,
  fileId: string
): ParsedPdfVoter[];
export function parseVoterListPdf(
  pdfDoc: any,
  fileName: string,
  fileId: string,
  onProgress?: (currentPage: number, totalPages: number) => void
): Promise<ParsedPdfResult>;
