import {describe,expect,it} from 'vitest';
import {parseDocument} from '../../apps/server/src/document-parser';
import {syntheticDocx,syntheticPdf,syntheticXlsx} from '../support/documents';

describe('bounded document workers',()=>{
  it('reads quoted CSV cells, DOCX paragraphs, PDF text and XLSX worksheets',async()=>{
    const csv=await parseDocument('fixture.csv',Buffer.from('Question,Category\r\n"Does this support commas, and exports?",Synthetic\r\n'));
    expect(csv.tables[0]?.rows[1]?.[0]).toBe('Does this support commas, and exports?');
    const docx=await parseDocument('fixture.docx',syntheticDocx());
    expect(docx.text).toContain('Synthetic document evidence.\nSecond synthetic paragraph.');
    const pdf=await parseDocument('fixture.pdf',syntheticPdf());
    expect(pdf.text).toContain('Synthetic PDF evidence.');
    const xlsx=await parseDocument('fixture.xlsx',syntheticXlsx());
    expect(xlsx.tables[0]?.name).toBe('Synthetic questions');
    expect(xlsx.tables[0]?.rows[1]?.[0]).toContain('support export');
  },30_000);
  it('rejects unsupported, empty, malformed and oversized files without a successful fallback',async()=>{
    await expect(parseDocument('fixture.exe',Buffer.from('fixture'))).rejects.toThrow(/TXT/);
    await expect(parseDocument('fixture.txt',new Uint8Array())).rejects.toThrow(/1 byte/);
    await expect(parseDocument('fixture.txt',new Uint8Array(8_000_001))).rejects.toThrow(/8 MB/);
    await expect(parseDocument('fixture.pdf',Buffer.from('This is not a PDF.'))).rejects.toThrow(/parsing/i);
  });
});
