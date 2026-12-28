                struct Params {
                    width: u32,
                    height: u32,
                    radius: u32,
                    horizontal: u32
                };

                @group(0) @binding(0) var<storage, read> input: array<f32>;
                @group(0) @binding(1) var<storage, read_write> output: array<f32>;
                @group(0) @binding(2) var<storage, read> weights: array<f32>;
                @group(0) @binding(3) var<uniform> params: Params;

                @compute @workgroup_size(8, 8)
                fn main(@builtin(global_invocation_id) id: vec3<u32>) {
                    let x = id.x;
                    let y = id.y;

                    if (x >= params.width || y >= params.height) {
                        return;
                    }

                    let radius = i32(params.radius);
                    var sum = 0.0;

                    for (var i = -radius; i <= radius; i = i + 1) {
                        var sx = i32(x);
                        var sy = i32(y);

                        if (params.horizontal == 1u) {
                            sx = sx + i;
                        } else {
                            sy = sy + i;
                        }

                        sx = clamp(sx, 0, i32(params.width) - 1);
                        sy = clamp(sy, 0, i32(params.height) - 1);

                        let sample = input[u32(sy) * params.width + u32(sx)];
                        sum = sum + sample * weights[u32(i + radius)];
                    }

                    output[y * params.width + x] = sum;
                }
            