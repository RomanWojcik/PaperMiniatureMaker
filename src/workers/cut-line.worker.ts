
/// <reference types="@webgpu/types" />
import morphShader from '../shaders/morphology.wgsl?raw';
import blurShader from '../shaders/gaussian-blur.wgsl?raw';
import outputShader from '../shaders/output.wgsl?raw';

interface CutLineRequest {
    id: number;
    bitmap: ImageBitmap;
    mergeRadius: number;
    expansionRadius: number;
    smoothingRadius: number;
    color: string;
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

interface GpuResources {
    device: GPUDevice;
    morphPipeline: GPUComputePipeline;
    blurPipeline: GPUComputePipeline;
    outputPipeline: GPUComputePipeline;
}

const workerScope = self as unknown as DedicatedWorkerGlobalScope;

let gpuPromise: Promise<GpuResources> | null = null;

async function getGpu(): Promise<GpuResources> {
    if (!gpuPromise) {
        gpuPromise = (async () => {
            if (!navigator.gpu)
                throw new Error('WebGPU is not supported in this browser.');

            const adapter = await navigator.gpu.requestAdapter();

            if (!adapter)
                throw new Error('No WebGPU adapter is available.');

            const device = await adapter.requestDevice();

            async function createShader(
                label: string,
                code: string
            ): Promise<GPUShaderModule> {
                const module = device.createShaderModule({ label, code });
                const compilation = await module.getCompilationInfo();

                const errors = compilation.messages.filter(
                    message => message.type === 'error'
                );

                if (errors.length > 0) {
                    const details = errors.map(message =>
                        `${label}:${message.lineNum}:${message.linePos} ${message.message}`
                    ).join('\n');

                    throw new Error(`WGSL compilation failed:\n${details}`);
                }

                return module;
            }

            const morphModule = await createShader(
                'Morphology shader',
                morphShader
            );

            const blurModule = await createShader(
                'Gaussian blur shader',
                blurShader
            );

            const outputModule = await createShader(
                'Output shader',
                outputShader
            );

            return {
                device,
                morphPipeline: device.createComputePipeline({
                    label: 'Morphology pipeline',
                    layout: 'auto',
                    compute: {
                        module: morphModule,
                        entryPoint: 'main'
                    }
                }),
                blurPipeline: device.createComputePipeline({
                    label: 'Blur pipeline',
                    layout: 'auto',
                    compute: {
                        module: blurModule,
                        entryPoint: 'main'
                    }
                }),
                outputPipeline: device.createComputePipeline({
                    label: 'Output pipeline',
                    layout: 'auto',
                    compute: {
                        module: outputModule,
                        entryPoint: 'main'
                    }
                })
            };
        })();
    }

    return gpuPromise;
}

function createGaussianWeights(radius: number): Float32Array {
    const sigma = Math.max(radius / 2, 0.5);
    const weights = new Float32Array(radius * 2 + 1);

    let total = 0;

    for (let i = -radius; i <= radius; i++) {
        const weight = Math.exp(-(i * i) / (2 * sigma * sigma));
        weights[i + radius] = weight;
        total += weight;
    }

    for (let i = 0; i < weights.length; i++)
        weights[i] /= total;

    return weights;
}

async function createCutLineMask(
    request: CutLineRequest
): Promise<CutLineResponse> {
    const {
        bitmap,
        mergeRadius,
        expansionRadius,
        smoothingRadius,
        color
    } = request;

    const radii = [mergeRadius, expansionRadius, smoothingRadius];

    if (radii.some(value => !Number.isInteger(value) || value < 0))
        throw new RangeError('Cut-line radii must be non-negative integers.');

    if (!/^#[0-9a-fA-F]{6}$/.test(color))
        throw new RangeError('Invalid cut-line colour.');

    const {
        device,
        morphPipeline,
        blurPipeline,
        outputPipeline
    } = await getGpu();

    const width = bitmap.width;
    const height = bitmap.height;

    const padding = mergeRadius + expansionRadius + smoothingRadius + 2;
    const outputWidth = width + padding * 2;
    const outputHeight = height + padding * 2;
    const pixelCount = outputWidth * outputHeight;

    const alphaCanvas = new OffscreenCanvas(width, height);
    const alphaCtx = alphaCanvas.getContext('2d');

    if (!alphaCtx)
        throw new Error('Could not create image context.');

    alphaCtx.drawImage(bitmap, 0, 0);

    const imageData = alphaCtx.getImageData(0, 0, width, height);

    const inputData = new Float32Array(pixelCount);

    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const sourceIndex = (y * width + x) * 4 + 3;
            const targetIndex = (y + padding) * outputWidth + x + padding;

            inputData[targetIndex] = imageData.data[sourceIndex] >= 10 ? 1 : 0;
        }
    }

    const buffers: GPUBuffer[] = [];

    function createBuffer(
        size: number,
        usage: GPUBufferUsageFlags
    ): GPUBuffer {
        const buffer = device.createBuffer({
            size: Math.max(4, Math.ceil(size / 4) * 4),
            usage
        });

        buffers.push(buffer);
        return buffer;
    }

    function createStorageBuffer(data: Float32Array): GPUBuffer {
        const buffer = createBuffer(
            data.byteLength,
            GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
        );

        device.queue.writeBuffer(buffer, 0, data);
        return buffer;
    }

    function createUniformBuffer(values: Uint32Array): GPUBuffer {
        const buffer = createBuffer(
            values.byteLength,
            GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
        );

        device.queue.writeBuffer(buffer, 0, values);
        return buffer;
    }

    function dispatchMorph(
        encoder: GPUCommandEncoder,
        input: GPUBuffer,
        output: GPUBuffer,
        radius: number,
        mode: number
    ): void {
        const uniform = createUniformBuffer(
            new Uint32Array([outputWidth, outputHeight, radius, mode])
        );

        const bindGroup = device.createBindGroup({
            layout: morphPipeline.getBindGroupLayout(0),
            entries: [
                { binding: 0, resource: { buffer: input } },
                { binding: 1, resource: { buffer: output } },
                { binding: 2, resource: { buffer: uniform } }
            ]
        });

        const pass = encoder.beginComputePass();
        pass.setPipeline(morphPipeline);
        pass.setBindGroup(0, bindGroup);
        pass.dispatchWorkgroups(
            Math.ceil(outputWidth / 8),
            Math.ceil(outputHeight / 8)
        );
        pass.end();
    }

    function dispatchBlur(
        encoder: GPUCommandEncoder,
        input: GPUBuffer,
        output: GPUBuffer,
        weights: GPUBuffer,
        radius: number,
        horizontal: boolean
    ): void {
        const uniform = createUniformBuffer(
            new Uint32Array([
                outputWidth,
                outputHeight,
                radius,
                horizontal ? 1 : 0
            ])
        );

        const bindGroup = device.createBindGroup({
            layout: blurPipeline.getBindGroupLayout(0),
            entries: [
                { binding: 0, resource: { buffer: input } },
                { binding: 1, resource: { buffer: output } },
                { binding: 2, resource: { buffer: weights } },
                { binding: 3, resource: { buffer: uniform } }
            ]
        });

        const pass = encoder.beginComputePass();
        pass.setPipeline(blurPipeline);
        pass.setBindGroup(0, bindGroup);
        pass.dispatchWorkgroups(
            Math.ceil(outputWidth / 8),
            Math.ceil(outputHeight / 8)
        );
        pass.end();
    }

    try {
        const inputBuffer = createStorageBuffer(inputData);

        const dilationBuffer = createBuffer(
            pixelCount * 4,
            GPUBufferUsage.STORAGE
        );

        const closedBuffer = createBuffer(
            pixelCount * 4,
            GPUBufferUsage.STORAGE
        );

        const expandedBuffer = createBuffer(
            pixelCount * 4,
            GPUBufferUsage.STORAGE
        );

        const horizontalBuffer = createBuffer(
            pixelCount * 4,
            GPUBufferUsage.STORAGE
        );

        const blurredBuffer = createBuffer(
            pixelCount * 4,
            GPUBufferUsage.STORAGE
        );

        const outputBuffer = createBuffer(
            pixelCount * 4,
            GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC
        );

        const weightsData = createGaussianWeights(smoothingRadius);
        const weightsBuffer = createStorageBuffer(weightsData);

        const encoder = device.createCommandEncoder();

        // Morphological closing: dilation followed by erosion.
        dispatchMorph(
            encoder,
            inputBuffer,
            dilationBuffer,
            mergeRadius,
            0
        );

        dispatchMorph(
            encoder,
            dilationBuffer,
            closedBuffer,
            mergeRadius,
            1
        );

        // Expand the silhouette.
        dispatchMorph(
            encoder,
            closedBuffer,
            expandedBuffer,
            expansionRadius,
            0
        );

        // Separable Gaussian blur.
        dispatchBlur(
            encoder,
            expandedBuffer,
            horizontalBuffer,
            weightsBuffer,
            smoothingRadius,
            true
        );

        dispatchBlur(
            encoder,
            horizontalBuffer,
            blurredBuffer,
            weightsBuffer,
            smoothingRadius,
            false
        );

        // Threshold and colour the final mask.
        const red = parseInt(color.slice(1, 3), 16);
        const green = parseInt(color.slice(3, 5), 16);
        const blue = parseInt(color.slice(5, 7), 16);

        const outputParams = createUniformBuffer(
            new Uint32Array([
                outputWidth,
                outputHeight,
                red,
                green,
                blue,
                0,
                0,
                0
            ])
        );

        const outputBindGroup = device.createBindGroup({
            layout: outputPipeline.getBindGroupLayout(0),
            entries: [
                { binding: 0, resource: { buffer: blurredBuffer } },
                { binding: 1, resource: { buffer: outputBuffer } },
                { binding: 2, resource: { buffer: outputParams } }
            ]
        });

        const outputPass = encoder.beginComputePass();
        outputPass.setPipeline(outputPipeline);
        outputPass.setBindGroup(0, outputBindGroup);
        outputPass.dispatchWorkgroups(
            Math.ceil(outputWidth / 8),
            Math.ceil(outputHeight / 8)
        );
        outputPass.end();

        // Read the finished RGBA image back from the GPU.
        const readbackBuffer = createBuffer(
            pixelCount * 4,
            GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ
        );

        encoder.copyBufferToBuffer(
            outputBuffer,
            0,
            readbackBuffer,
            0,
            pixelCount * 4
        );

        device.queue.submit([encoder.finish()]);

        await readbackBuffer.mapAsync(GPUMapMode.READ);

        const rgba = new Uint8ClampedArray(
            readbackBuffer.getMappedRange().slice(0)
        );

        readbackBuffer.unmap();

        const maskCanvas = new OffscreenCanvas(outputWidth, outputHeight);
        const maskCtx = maskCanvas.getContext('2d');

        if (!maskCtx)
            throw new Error('Could not create output canvas context.');

        const result = new ImageData(rgba, outputWidth, outputHeight);
        maskCtx.putImageData(result, 0, 0);

        return {
            id: request.id,
            bitmap: maskCanvas.transferToImageBitmap(),
            padding
        };
    } finally {
        for (const buffer of buffers)
            buffer.destroy();
    }
}

let processingQueue = Promise.resolve();

async function processRequest(request: CutLineRequest): Promise<void> {
    try {
        const result = await createCutLineMask(request);
        workerScope.postMessage(result, [result.bitmap]);
    } catch (error) {
        const response: CutLineError = {
            id: request.id,
            error: error instanceof Error ? error.message : String(error)
        };

        workerScope.postMessage(response);
    } finally {
        request.bitmap.close();
    }
}

workerScope.onmessage = (event: MessageEvent<CutLineRequest>) => {
    const request = event.data;

    processingQueue = processingQueue.then(
        () => processRequest(request),
        () => processRequest(request)
    );
};
