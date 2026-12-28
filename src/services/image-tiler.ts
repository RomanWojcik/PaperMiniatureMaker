
export interface ImagePlacement {
    x: number;
    y: number;
    width: number;
    height: number;
    flipped: boolean;
}

export interface ImageLayout {
    width: number;
    height: number;
    spacing: number;
    separatorWidth: number;
    separatorHeight: number;
    placements: ImagePlacement[];
}

export function calculateWidth(
    targetHeight: number,
    originalWidth: number,
    originalHeight: number
): number {
    return Math.round(targetHeight * originalWidth / originalHeight);
}

export function calculateLayout(
    imageWidth: number,
    imageHeight: number,
    pageWidth: number,
    pageHeight: number,
    copies: number,
    targetHeight: number,
    margin: number,
    border: number,
    spacing: number,
    separatorWidth: number,
    separatorHeight: number
): ImageLayout {
    if (imageWidth <= 0 || imageHeight <= 0)
        throw new RangeError('Image dimensions must be positive.');

    if (pageWidth <= 0 || pageHeight <= 0)
        throw new RangeError('Page dimensions must be positive.');

    if (!Number.isInteger(copies) || copies < 1)
        throw new RangeError('Copies must be a positive integer.');

    if (targetHeight <= 0)
        throw new RangeError('Target height must be positive.');

    if ([margin, border, spacing, separatorWidth, separatorHeight].some(value => value < 0))
        throw new RangeError('Measurements cannot be negative.');

    const width = calculateWidth(targetHeight, imageWidth, imageHeight);

   const availableWidth = pageWidth - 2 * margin;
const availableHeight = pageHeight - 2 * margin;

const pairHeight = targetHeight * 2 + spacing;

if (width > availableWidth || pairHeight > availableHeight)
    throw new Error('The prescribed image dimensions do not fit on this page.');

const placements: ImagePlacement[] = [];

let x = margin;
let y = margin;

for (let i = 0; i < copies; i++) {
    if (x + width > pageWidth - margin) {
        x = margin;
        y += pairHeight + border;
    }

    if (y + pairHeight > pageHeight - margin)
        throw new Error('Not all copies fit on this page.');

    placements.push({
        x,
        y,
        width,
        height: targetHeight,
        flipped: false
    });

    placements.push({
        x,
        y: y + targetHeight + spacing,
        width,
        height: targetHeight,
        flipped: true
    });

    x += width + border;
}

return {
    width: pageWidth,
    height: pageHeight,
    spacing,
    separatorWidth,
    separatorHeight,
    placements
};
}

export function renderLayout(
    ctx: CanvasRenderingContext2D,
    image: HTMLImageElement,
    layout: ImageLayout,
    cutLine?: { canvas: HTMLCanvasElement | ImageBitmap; padding: number }
): void {
    // Draw separators first.
    ctx.fillStyle = '#FFFFFF';

    for (const placement of layout.placements) {
        if (placement.flipped)
            continue;

        ctx.fillRect(
            placement.x + (placement.width - layout.separatorWidth) / 2,
            placement.y + placement.height +
                (layout.spacing - layout.separatorHeight) / 2,
            layout.separatorWidth,
            layout.separatorHeight
        );
    }

    // Draw cut lines behind the images.
    if (cutLine) {
        for (const placement of layout.placements) {
            const scaleX = placement.width / image.naturalWidth;
            const scaleY = placement.height / image.naturalHeight;

            const x = placement.x - cutLine.padding * scaleX;
            const y = placement.y - cutLine.padding * scaleY;

            const width = cutLine.canvas.width * scaleX;
            const height = cutLine.canvas.height * scaleY;

            ctx.save();

            if (placement.flipped) {
                ctx.translate(placement.x, placement.y + placement.height);
                ctx.scale(1, -1);

                ctx.drawImage(
                    cutLine.canvas,
                    -cutLine.padding * scaleX,
                    -cutLine.padding * scaleY,
                    width,
                    height
                );
            } else {
                ctx.drawImage(
                    cutLine.canvas,
                    x,
                    y,
                    width,
                    height
                );
            }

            ctx.restore();
        }
    }

    // Draw original and mirrored images.
    for (const placement of layout.placements) {
        if (!placement.flipped) {
            ctx.drawImage(
                image,
                placement.x,
                placement.y,
                placement.width,
                placement.height
            );
            continue;
        }

        ctx.save();
        ctx.translate(placement.x, placement.y + placement.height);
        ctx.scale(1, -1);

        ctx.drawImage(
            image,
            0,
            0,
            placement.width,
            placement.height
        );

        ctx.restore();
    }
}
