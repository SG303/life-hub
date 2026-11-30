import { describe, expect, it } from 'vitest';
import { attachmentKind, fitWithin, formatSize, jpegName, sizeError } from './attachments';

describe('chat attachments (client)', () => {
  it('accepts pictures, PDFs and text files and nothing else', () => {
    expect(attachmentKind({ name: 'IMG_1234.jpg', type: 'image/jpeg' })).toBe('image');
    expect(attachmentKind({ name: 'shot.png', type: 'image/png' })).toBe('image');
    expect(attachmentKind({ name: 'brief.pdf', type: 'application/pdf' })).toBe('pdf');
    expect(attachmentKind({ name: 'brief.PDF', type: '' })).toBe('pdf');
    expect(attachmentKind({ name: 'liste.csv', type: 'text/csv' })).toBe('text');
    expect(attachmentKind({ name: 'notiz.md', type: '' })).toBe('text');
    expect(attachmentKind({ name: 'logo.svg', type: 'image/svg+xml' })).toBeUndefined();
    expect(attachmentKind({ name: 'brief.docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' })).toBeUndefined();
  });

  it('scales pictures down to 2048 px on the longest side and never up', () => {
    expect(fitWithin(4032, 3024)).toEqual({ width: 2048, height: 1536 });
    expect(fitWithin(3024, 4032)).toEqual({ width: 1536, height: 2048 });
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 });
  });

  it('names limits and sizes in German', () => {
    expect(sizeError('pdf', 21 * 1024 * 1024)).toBe('PDF zu gross (max. 20 MB).');
    expect(sizeError('text', 1000)).toBeUndefined();
    expect(jpegName('Screenshot 2026.png')).toBe('Screenshot 2026.jpg');
    expect(formatSize(1536 * 1024)).toBe('1,5 MB');
    expect(formatSize(2048)).toBe('2 KB');
  });
});
