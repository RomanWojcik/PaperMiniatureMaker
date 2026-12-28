export interface CutLineMask {
    canvas: ImageBitmap;
    padding: number;
}

interface CutLineResponse {
    id: number;
    bitmap: ImageBitmap;
    padding: number;
}

interface CutLineError {
    id: number;
    error: string;
}

type WorkerResponse = CutLineResponse | CutLineError;

const worker = new Worker(
    new URL('../workers/cut-line.worker.ts', import.meta.url),
    { type: 'module' }
);

let nextRequestId = 0;

const pendingRequests = new Map<
    number,
    {
        resolve: (mask: CutLineMask) => void;
        reject: (error: Error) => void;
    }
>();

worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
    const response = event.data;
    const pending = pendingRequests.get(response.id);

    if (!pending) {
        if ('bitmap' in response)
            response.bitmap.close();

        return;
    }

    pendingRequests.delete(response.id);

    if ('error' in response) {
        pending.reject(new Error(response.error));
        return;
    }

    pending.resolve({
        canvas: response.bitmap,
        padding: response.padding
    });
};

worker.onerror = event => {
    const error = new Error(event.message || 'Cut-line worker failed.');

    for (const pending of pendingRequests.values())
        pending.reject(error);

    pendingRequests.clear();
};

export async function createCutLineMask(
    image: HTMLImageElement,
    mergeRadius: number,
    expansionRadius: number,
    smoothingRadius: number,
    color: string = '#ffffff'
): Promise<CutLineMask> {
    const bitmap = await createImageBitmap(image);
    const id = ++nextRequestId;

    return new Promise<CutLineMask>((resolve, reject) => {
        pendingRequests.set(id, { resolve, reject });

        worker.postMessage({
            id,
            bitmap,
            mergeRadius,
            expansionRadius,
            smoothingRadius,
            color
        }, [bitmap]);
    });
}