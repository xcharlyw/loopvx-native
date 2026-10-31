import { DOWNLOAD_CHUNK, UPLOAD_CHUNK, downloadRange, looksBlocked, nextOffset, totalOf, uploadChunks } from './driveRelay';

describe('looksBlocked', () => {
  it('a web page where Google speaks JSON or bytes is a block page', () => {
    expect(looksBlocked('text/html; charset=UTF-8', '')).toBe(true);
    expect(looksBlocked(null, '<!--# Id: streamingmedia.html -->\n<!DOCTYPE HTML>')).toBe(true);
    expect(looksBlocked('application/json', '{"error":{"code":403,"message":"nope"}}')).toBe(false);
    expect(looksBlocked('application/json', '')).toBe(false);
  });
});

describe('uploadChunks', () => {
  it('cuts a file into Content-Range pieces that are multiples of 256 KiB, the last one shorter', () => {
    expect(UPLOAD_CHUNK % (256 * 1024)).toBe(0);
    const total = UPLOAD_CHUNK * 2 + 10;
    const chunks = uploadChunks(total);
    expect(chunks).toHaveLength(3);
    expect(chunks[0]).toEqual({ start: 0, end: UPLOAD_CHUNK, range: `bytes 0-${UPLOAD_CHUNK - 1}/${total}` });
    expect(chunks[2]).toEqual({ start: UPLOAD_CHUNK * 2, end: total, range: `bytes ${UPLOAD_CHUNK * 2}-${total - 1}/${total}` });
    expect(chunks.reduce((n, c) => n + c.end - c.start, 0)).toBe(total);
  });
  it('a small file is one piece, an empty one says so', () => {
    expect(uploadChunks(100)).toEqual([{ start: 0, end: 100, range: 'bytes 0-99/100' }]);
    expect(uploadChunks(0)[0].range).toBe('bytes */0');
  });
});

describe('download ranges', () => {
  it('reads the total from Content-Range and asks for consecutive pieces under the answer limit', () => {
    expect(totalOf('bytes 0-3145727/9000000')).toBe(9000000);
    expect(totalOf('bytes */0')).toBe(0);
    expect(totalOf(null)).toBeNull();
    expect(downloadRange(0)).toBe(`bytes=0-${DOWNLOAD_CHUNK - 1}`);
    expect(downloadRange(2)).toBe(`bytes=${DOWNLOAD_CHUNK * 2}-${DOWNLOAD_CHUNK * 3 - 1}`);
    expect(DOWNLOAD_CHUNK).toBeLessThan(4.5 * 1024 * 1024);
  });
});

describe('nextOffset', () => {
  it('continues one past the last byte Drive confirmed, from 0 when it has none', () => {
    expect(nextOffset('bytes=0-2097151')).toBe(2097152);
    expect(nextOffset('bytes=0-1048575')).toBe(1048576); // Drive kept only half a piece
    expect(nextOffset(null)).toBe(0);
    expect(nextOffset('')).toBe(0);
  });
});
