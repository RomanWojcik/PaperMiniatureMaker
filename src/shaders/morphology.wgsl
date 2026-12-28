                struct Params {
                    width: u32,
                    height: u32,
                    radius: u32,
                    mode: u32
                };

                @group(0) @binding(0) var<storage, read> input: array<f32>;
                @group(0) @binding(1) var<storage, read_write> output: array<f32>;
                @group(0) @binding(2) var<uniform> params: Params;

                @compute @workgroup_size(8, 8)
                fn main(@builtin(global_invocation_id) id: vec3<u32>) {
                    let x = id.x;
                    let y = id.y;

                    if (x >= params.width || y >= params.height) {
                        return;
                    }

                    let radius = i32(params.radius);
                    let radiusSquared = radius * radius;

                    var result = select(0.0, 1.0, params.mode == 1u);

                    for (var dy = -radius; dy <= radius; dy = dy + 1) {
                        for (var dx = -radius; dx <= radius; dx = dx + 1) {
                            if (dx * dx + dy * dy > radiusSquared) {
                                continue;
                            }

                            let sx = i32(x) + dx;
                            let sy = i32(y) + dy;

                            var sample = 1.0;

                            if (
                                sx >= 0 &&
                                sy >= 0 &&
                                sx < i32(params.width) &&
                                sy < i32(params.height)
                            ) {
                                sample = input[u32(sy) * params.width + u32(sx)];
                            } else if (params.mode == 0u) {
                                sample = 0.0;
                            }

                            if (params.mode == 0u) {
                                result = max(result, sample);
                            } else {
                                result = min(result, sample);
                            }
                        }
                    }

                    output[y * params.width + x] = result;
                }
        