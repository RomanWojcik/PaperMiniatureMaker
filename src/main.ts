import './style.css';

import {
    getPageDimensions,
    mmToPixels,
    pixelsToMm,
    OUTPUT_PPI,
    exportCanvasAsPng,
    type PrintFormat
} from './services/print-utils';

import {
    calculateLayout,
    renderLayout,
    type ImageLayout
} from './services/image-tiler';

import { createCutLineMask, type CutLineMask } from './services/cut-line';

import { initializeNumberSteppers } from './ui/number-steppers';

initializeNumberSteppers();

const chooseImageButton = document.querySelector<HTMLButtonElement>('#choose-image')!;
const fileInput = document.querySelector<HTMLInputElement>('#file-input')!;
const doOutlineInput = document.querySelector<HTMLInputElement>('#do-outline')!;
const outlineSettings = document.querySelector<HTMLDivElement>('#outline-settings')!;
const canvas = document.querySelector<HTMLCanvasElement>('#preview')!;
const ctx = canvas.getContext('2d')!;
const exportButton = document.querySelector<HTMLButtonElement>('#export')!;

const zoomSlider = document.querySelector<HTMLInputElement>('#zoom')!;
const zoomValue = document.querySelector<HTMLSpanElement>('#zoom-value')!;
const zoomFitButton = document.querySelector<HTMLButtonElement>('#zoom-fit')!;
const pageContainer = document.querySelector<HTMLDivElement>('#page-container')!;
const canvasStage = document.querySelector<HTMLDivElement>('#canvas-stage')!;

type MeasurementUnit = 'mm' | 'px';

let currentUnit: MeasurementUnit =
    document.querySelector<HTMLInputElement>('input[name="unit"]:checked')!.value as MeasurementUnit;

let sourceImage: HTMLImageElement | null = null;
let currentLayout: ImageLayout | null = null;
let currentCutLine: CutLineMask | null = null;

let cutLineRequest = 0;
let cutLineRefreshTimer: number | undefined;

// Zoom and panning

let zoom = 1;
let fitScale = 1;

let spacePressed = false;
let isPanning = false;

let panStartX = 0;
let panStartY = 0;
let scrollStartX = 0;
let scrollStartY = 0;

function updateCanvasSize(): void {
    if (!canvas.width || !canvas.height) {
        canvasStage.style.width = '100%';
        canvasStage.style.height = '100%';
        return;
    }

   const availableWidth = Math.max(1, pageContainer.clientWidth - 32);
const availableHeight = Math.max(1, pageContainer.clientHeight - 32);

    // Start at 80% of the available preview area.
    // Zooming can grow the canvas beyond the viewport.
    fitScale = Math.min(
        availableWidth / canvas.width,
        availableHeight / canvas.height
    ) * 1;

    const displayScale = fitScale * zoom;

    const displayWidth = canvas.width * displayScale;
    const displayHeight = canvas.height * displayScale;

    canvas.style.width = `${displayWidth}px`;
    canvas.style.height = `${displayHeight}px`;

    canvasStage.style.width = `${Math.max(pageContainer.clientWidth, displayWidth + 32)}px`;
    canvasStage.style.height = `${Math.max(pageContainer.clientHeight, displayHeight + 32)}px`;
}

function setZoom(nextZoom: number, anchorX?: number, anchorY?: number): void {
    const nextValue = Math.max(0.25, Math.min(4, nextZoom));

    if (nextValue === zoom)
        return;

    let relativeX = 0.5;
    let relativeY = 0.5;

    if (anchorX !== undefined && anchorY !== undefined) {
        const rect = canvas.getBoundingClientRect();

        relativeX = (anchorX - rect.left) / rect.width;
        relativeY = (anchorY - rect.top) / rect.height;
    }

    zoom = nextValue;

    updateCanvasSize();

    if (anchorX !== undefined && anchorY !== undefined) {
        const rect = canvas.getBoundingClientRect();

        pageContainer.scrollLeft += rect.left + relativeX * rect.width - anchorX;
        pageContainer.scrollTop += rect.top + relativeY * rect.height - anchorY;
    }

    zoomSlider.value = String(Math.round(zoom * 100));
    zoomValue.textContent = `${Math.round(zoom * 100)}%`;
}

zoomSlider.addEventListener('input', () => {
    setZoom(Number(zoomSlider.value) / 100);
});

zoomFitButton.addEventListener('click', () => {
    setZoom(1);
    pageContainer.scrollLeft = 0;
    pageContainer.scrollTop = 0;
});

pageContainer.addEventListener('wheel', event => {
    if (!event.ctrlKey && !event.metaKey)
        return;

    event.preventDefault();

    const factor = Math.exp(-event.deltaY * 0.0015);

    setZoom(
        zoom * factor,
        event.clientX,
        event.clientY
    );
}, { passive: false });

// Space + left mouse button, or middle mouse button, to pan.

document.addEventListener('keydown', event => {
    const target = event.target as HTMLElement;

    if (
        event.code === 'Space' &&
        !target.matches('input, textarea, select, button')
    ) {
        event.preventDefault();
        spacePressed = true;
    }
});

document.addEventListener('keyup', event => {
    if (event.code === 'Space')
        spacePressed = false;
});

window.addEventListener('blur', () => {
    spacePressed = false;
    isPanning = false;
    pageContainer.classList.remove('panning');
});

pageContainer.addEventListener('pointerdown', event => {
    const shouldPan = (event.button === 0 && spacePressed) || event.button === 1;

    if (!shouldPan)
        return;

    event.preventDefault();

    isPanning = true;

    panStartX = event.clientX;
    panStartY = event.clientY;

    scrollStartX = pageContainer.scrollLeft;
    scrollStartY = pageContainer.scrollTop;

    pageContainer.classList.add('panning');
    pageContainer.setPointerCapture(event.pointerId);
});

pageContainer.addEventListener('pointermove', event => {
    if (!isPanning)
        return;

    pageContainer.scrollLeft = scrollStartX - (event.clientX - panStartX);
    pageContainer.scrollTop = scrollStartY - (event.clientY - panStartY);
});

function stopPanning(event: PointerEvent): void {
    if (!isPanning)
        return;

    isPanning = false;
    pageContainer.classList.remove('panning');

    if (pageContainer.hasPointerCapture(event.pointerId))
        pageContainer.releasePointerCapture(event.pointerId);
}

pageContainer.addEventListener('pointerup', stopPanning);
pageContainer.addEventListener('pointercancel', stopPanning);

const resizeObserver = new ResizeObserver(() => {
    updateCanvasSize();
});

resizeObserver.observe(pageContainer);

// Unit conversion

function convertUnits(nextUnit: MeasurementUnit): void {
    if (nextUnit === currentUnit)
        return;

    const measurementIds = [
        'target-height',
        'spacing',
        'separator-width',
        'separator-height',
        'border',
        'margin'
    ];

    for (const id of measurementIds) {
        const input = document.querySelector<HTMLInputElement>(`#${id}`)!;
        const value = Number(input.value);

        if (!Number.isFinite(value))
            continue;

        if (nextUnit === 'px')
            input.value = String(mmToPixels(value, OUTPUT_PPI));
        else
            input.value = pixelsToMm(value, OUTPUT_PPI).toFixed(2);
    }

    currentUnit = nextUnit;
    renderPreview();
}

// Cut-line generation

function clearCutLine(): void {
    currentCutLine?.canvas.close();
    currentCutLine = null;
}

function scheduleCutLineRefresh(): void {
    window.clearTimeout(cutLineRefreshTimer);

    cutLineRefreshTimer = window.setTimeout(() => {
        refreshCutLine();
    }, 200);
}

async function refreshCutLine(): Promise<void> {
    window.clearTimeout(cutLineRefreshTimer);

    const request = ++cutLineRequest;

    if (!sourceImage || !doOutlineInput.checked) {
        clearCutLine();
        renderPreview();
        return;
    }

    const image = sourceImage;

    const mergeRadius = Number(
        document.querySelector<HTMLInputElement>('#merge-radius')!.value
    );

    const expansionRadius = Number(
        document.querySelector<HTMLInputElement>('#expansion-radius')!.value
    );

    const smoothingRadius = Number(
        document.querySelector<HTMLInputElement>('#smoothing-radius')!.value
    );

    try {
        const result = await createCutLineMask(
            image,
            mergeRadius,
            expansionRadius,
            smoothingRadius
        );

        // Discard and release results from outdated requests.
        if (request !== cutLineRequest || image !== sourceImage) {
            result.canvas.close();
            return;
        }

        clearCutLine();
        currentCutLine = result;
    } catch (error) {
        if (request !== cutLineRequest)
            return;

        console.error('Cut-line generation failed:', error);
        clearCutLine();
    }

    renderPreview();
}

// Layout calculation

function calculateCurrentLayout(): ImageLayout | null {
    if (!sourceImage)
        return null;

    try {
        const format = document.querySelector<HTMLSelectElement>('#format')!.value as PrintFormat;
        const isMm = document.querySelector<HTMLInputElement>('input[name="unit"]:checked')!.value === 'mm';

        function getPixelValue(id: string): number {
            const input = document.querySelector<HTMLInputElement>(`#${id}`)!;
            const value = Number(input.value);

            if (!Number.isFinite(value) || value < 0)
                throw new Error(`Invalid value: ${id}`);

            return isMm ? mmToPixels(value, OUTPUT_PPI) : Math.round(value);
        }

        const copies = Number(document.querySelector<HTMLInputElement>('#copies')!.value);
        const targetHeight = getPixelValue('target-height');

        if (!Number.isInteger(copies) || copies < 1 || targetHeight < 1)
            throw new Error('Invalid copies or target height.');

        const spacing = getPixelValue('spacing');
        const separatorWidth = getPixelValue('separator-width');
        const separatorHeight = getPixelValue('separator-height');
        const border = getPixelValue('border');
        const margin = getPixelValue('margin');

        const [pageWidth, pageHeight] = getPageDimensions(format);

        return calculateLayout(
            sourceImage.naturalWidth,
            sourceImage.naturalHeight,
            pageWidth,
            pageHeight,
            copies,
            targetHeight,
            margin,
            border,
            spacing,
            separatorWidth,
            separatorHeight
        );
    } catch (error) {
        console.warn('Layout calculation failed:', error);
        return null;
    }
}

// Preview rendering

function renderPreview(): void {
    currentLayout = calculateCurrentLayout();

    if (!currentLayout || !sourceImage) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        exportButton.disabled = true;
        updateCanvasSize();
        return;
    }

    canvas.width = currentLayout.width;
    canvas.height = currentLayout.height;

    ctx.clearRect(0, 0, canvas.width, canvas.height);

    renderLayout(ctx, sourceImage, currentLayout, currentCutLine ?? undefined);

    updateCanvasSize();

    exportButton.disabled = false;
}

// Export rendering

function renderExport(): HTMLCanvasElement {
    if (!sourceImage || !currentLayout)
        throw new Error('No valid layout available.');

    const exportCanvas = document.createElement('canvas');
    exportCanvas.width = currentLayout.width;
    exportCanvas.height = currentLayout.height;

    const exportCtx = exportCanvas.getContext('2d');

    if (!exportCtx)
        throw new Error('Could not create export canvas context.');

    renderLayout(exportCtx, sourceImage, currentLayout, currentCutLine ?? undefined);

    return exportCanvas;
}

// Image loading

chooseImageButton.addEventListener('click', () => {
    fileInput.click();
});

function loadImage(file: File): void {
    if (!file.type.startsWith('image/')) {
        console.warn('Unsupported file type:', file.type);
        return;
    }

    const url = URL.createObjectURL(file);
    const image = new Image();

    image.onload = () => {
        // Invalidate any processing belonging to the previous image.
        cutLineRequest++;
        clearCutLine();

        sourceImage = image;
        renderPreview();

        if (doOutlineInput.checked)
            refreshCutLine();

        URL.revokeObjectURL(url);
    };

    image.onerror = () => {
        console.error('Could not load image:', file.name);
        URL.revokeObjectURL(url);
    };

    image.src = url;
}

fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];

    if (file)
        loadImage(file);

    fileInput.value = '';
});

// Drag and drop

const dropTargets = [
    document.querySelector<HTMLButtonElement>('#choose-image')!,
    document.querySelector<HTMLDivElement>('#drop-area')!,
     document.querySelector<HTMLDivElement>('#drag-n-drop')!
];

document.addEventListener('dragover', (event: DragEvent) => {
    event.preventDefault();
});

document.addEventListener('drop', (event: DragEvent) => {
    if (!dropTargets.some(target => target.contains(event.target as Node)))
        event.preventDefault();
});

for (const target of dropTargets) {
    target.addEventListener('dragover', (event: Event) => {
        const dragEvent = event as DragEvent;
        event.preventDefault();
        dragEvent.dataTransfer!.dropEffect = 'copy';
        target.classList.add('drag-over');
    });

    target.addEventListener('dragleave', (event: Event) => {
        const dragEvent = event as DragEvent;

        if (dragEvent.relatedTarget instanceof Node && target.contains(dragEvent.relatedTarget))
            return;

        target.classList.remove('drag-over');
    });

    target.addEventListener('drop', (event: Event) => {
        const dragEvent = event as DragEvent;
        event.preventDefault();
        target.classList.remove('drag-over');

        const file = dragEvent.dataTransfer?.files[0];

        if (file)
            loadImage(file);
    });
}

// Outline settings

doOutlineInput.addEventListener('change', () => {
    outlineSettings.hidden = !doOutlineInput.checked;

    if (doOutlineInput.checked)
        refreshCutLine();
    else {
        cutLineRequest++;
        clearCutLine();
        renderPreview();
    }
});

const cutLineSettingIds = [
    'merge-radius',
    'expansion-radius',
    'smoothing-radius'
];

// General settings

const settings = document.querySelectorAll<HTMLInputElement | HTMLSelectElement>(
    '.settings input[type="number"], .settings select'
);

settings.forEach(input => {
    const isCutLineSetting = cutLineSettingIds.includes(input.id);

    if (isCutLineSetting) {
        input.addEventListener('input', scheduleCutLineRefresh);

        input.addEventListener('change', () => {
            window.clearTimeout(cutLineRefreshTimer);
            refreshCutLine();
        });
    } else {
        input.addEventListener('input', renderPreview);
        input.addEventListener('change', renderPreview);
    }
});

// Unit selector

document.querySelectorAll<HTMLInputElement>('input[name="unit"]').forEach(input => {
    input.addEventListener('change', () => {
        if (input.checked)
            convertUnits(input.value as MeasurementUnit);
    });
});

// PNG export

exportButton.addEventListener('click', async () => {
    try {
        const exportCanvas = renderExport();
        const blob = await exportCanvasAsPng(exportCanvas);

        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');

        link.href = url;
        link.download = 'ImageTiler.png';
        link.click();

        setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
        console.error('PNG export failed:', error);
    }
});