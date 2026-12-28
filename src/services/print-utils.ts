
export type PrintFormat = 'A0' | 'A1' | 'A2' | 'A3' | 'A4' | 'A5' | 'A6';

const DIN_FORMATS: Record<PrintFormat, [number, number]> = {
    A0: [841, 1189],
    A1: [594, 841],
    A2: [420, 594],
    A3: [297, 420],
    A4: [210, 297],
    A5: [148, 210],
    A6: [105, 148]
};

export const OUTPUT_PPI = 300;

export function getPageDimensions(format: PrintFormat): [number, number] {
    const [widthMm, heightMm] = DIN_FORMATS[format];

    return [
        mmToPixels(widthMm, OUTPUT_PPI),
        mmToPixels(heightMm, OUTPUT_PPI)
    ];
}

export function mmToPixels(mm: number, ppi: number): number {
    return Math.round(mm * ppi / 25.4);
}

export function pixelsToMm(pixels: number, ppi: number): number {
    return pixels * 25.4 / ppi;
}

function calculateCrc32(data: Uint8Array): number {
    let crc = 0xFFFFFFFF;

    for (const byte of data) {
        crc ^= byte;

        for (let i = 0; i < 8; i++) {
            crc = (crc >>> 1) ^ ((crc & 1) ? 0xEDB88320 : 0);
        }
    }

    return (crc ^ 0xFFFFFFFF) >>> 0;
}

function createPngChunk(type: string, data: Uint8Array): Uint8Array {
    const typeBytes = new TextEncoder().encode(type);
    const chunk = new Uint8Array(12 + data.length);
    const view = new DataView(chunk.buffer);

    view.setUint32(0, data.length);
    chunk.set(typeBytes, 4);
    chunk.set(data, 8);

    const crcInput = chunk.subarray(4, 8 + data.length);
    view.setUint32(8 + data.length, calculateCrc32(crcInput));

    return chunk;
}

export async function exportCanvasAsPng(
    canvas: HTMLCanvasElement,
    ppi: number = OUTPUT_PPI
): Promise<Blob> {
    const originalBlob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(blob => {
            if (blob)
                resolve(blob);
            else
                reject(new Error('Could not export canvas as PNG.'));
        }, 'image/png');
    });

    const bytes = new Uint8Array(await originalBlob.arrayBuffer());

    // PNG signature.
    const signature = bytes.subarray(0, 8);

    if (signature.length !== 8 || signature[0] !== 137 || signature[1] !== 80)
        throw new Error('Invalid PNG data.');

    // Find the end of the IHDR chunk.
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const ihdrLength = view.getUint32(8);
    const insertionPoint = 8 + 12 + ihdrLength;

    if (ihdrLength !== 13)
        throw new Error('Invalid PNG IHDR chunk.');

    // Convert pixels per inch to pixels per metre.
    const pixelsPerMetre = Math.round(ppi / 0.0254);

    const physData = new Uint8Array(9);
    const physView = new DataView(physData.buffer);

    physView.setUint32(0, pixelsPerMetre);
    physView.setUint32(4, pixelsPerMetre);
    physData[8] = 1;

    const physChunk = createPngChunk('pHYs', physData);

    const result = new Uint8Array(bytes.length + physChunk.length);

    result.set(bytes.subarray(0, insertionPoint), 0);
    result.set(physChunk, insertionPoint);
    result.set(bytes.subarray(insertionPoint), insertionPoint + physChunk.length);

    return new Blob([result], { type: 'image/png' });
}
