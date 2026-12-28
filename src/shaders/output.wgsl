struct Params {
                    width: u32,
                    height: u32,
                    red: u32,
                    green: u32,
                    blue: u32,
                    padding0: u32,
                    padding1: u32,
                    padding2: u32
                };

                @group(0) @binding(0) var<storage, read> input: array<f32>;
                @group(0) @binding(1) var<storage, read_write> output: array<u32>;
                @group(0) @binding(2) var<uniform> params: Params;

                @compute @workgroup_size(8, 8)
                fn main(@builtin(global_invocation_id) id: vec3<u32>) {
                    let x = id.x;
                    let y = id.y;

                    if (x >= params.width || y >= params.height) {
                        return;
                    }

                    let index = y * params.width + x;
                    let alpha = select(0u, 255u, input[index] >= 0.5);

                    output[index] =
                        params.red |
                        (params.green << 8u) |
                        (params.blue << 16u) |
                        (alpha << 24u);
                }