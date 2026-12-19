package com.johntyler.irontide.map

import android.opengl.GLES30

/**
 * GLSL ES 3.00 map shaders.
 * Fill and line style tables are packed into `RGBA32F` textures (3 rows for fills, 2 for lines)
 * to avoid UBO size limits on OpenGL ES 3.0 GPUs.
 */
object MapShaders {
    const val FILL_VERT = """#version 300 es
precision highp float;
layout(location = 0) in vec2 aPos;
layout(location = 1) in float aStyle;

uniform vec2 uViewport;
uniform vec2 uOffset;
uniform float uScale;
uniform vec2 uShift;

out vec2 vWorld;
flat out int vStyle;

vec4 toClip(vec2 screen) {
    return vec4(screen.x / uViewport.x * 2.0 - 1.0, 1.0 - screen.y / uViewport.y * 2.0, 0.0, 1.0);
}

void main() {
    vec2 p = aPos + uShift;
    gl_Position = toClip(p * uScale + uOffset);
    vWorld = p;
    vStyle = int(aStyle + 0.5);
}
"""

    const val FILL_FRAG = """#version 300 es
precision highp float;
in vec2 vWorld;
flat in int vStyle;

uniform vec2 uWorld;
uniform float uReliefAmount;
uniform sampler2D uRelief;
uniform sampler2D uStyles; // width = count, height = 3 (row 0 = base, row 1 = tint, row 2 = wash)

out vec4 outColor;

void main() {
    vec4 base = texelFetch(uStyles, ivec2(vStyle, 0), 0);
    vec4 tint = texelFetch(uStyles, ivec2(vStyle, 1), 0);
    vec4 wash = texelFetch(uStyles, ivec2(vStyle, 2), 0);
    vec4 c = base;
    if (uReliefAmount > 0.0) {
        float r = texture(uRelief, vWorld / uWorld).r;
        c.rgb *= mix(1.0, r, uReliefAmount);
    }
    c.rgb = mix(c.rgb, c.rgb * tint.rgb, tint.a);
    c.rgb = mix(c.rgb, wash.rgb, wash.a);
    outColor = vec4(c.rgb * c.a, c.a);
}
"""

    const val LINE_VERT = """#version 300 es
precision highp float;
layout(location = 0) in vec2 aA;
layout(location = 1) in vec2 aB;
layout(location = 2) in float aDist;
layout(location = 3) in float aStyle;

uniform vec2 uViewport;
uniform vec2 uOffset;
uniform float uScale;
uniform float uPixel;
uniform float uLayer;
uniform sampler2D uLineStyles; // width = count, height = 2 (row 0 = color, row 1 = width, dash, gap, layer)

out vec2 vLocal;
out float vLength;
out float vHalf;
out float vDist;
flat out int vStyle;

vec4 toClip(vec2 screen) {
    return vec4(screen.x / uViewport.x * 2.0 - 1.0, 1.0 - screen.y / uViewport.y * 2.0, 0.0, 1.0);
}

void main() {
    int stIdx = int(aStyle + 0.5);
    vec4 meta = texelFetch(uLineStyles, ivec2(stIdx, 1), 0);
    float width = meta.x;
    float layer = meta.w;
    if (width <= 0.0 || abs(layer - uLayer) > 0.1) {
        gl_Position = vec4(0.0, 0.0, -2.0, 1.0);
        vLocal = vec2(0.0);
        vLength = 0.0;
        vHalf = 0.0;
        vDist = 0.0;
        vStyle = stIdx;
        return;
    }
    vec2 a = aA * uScale + uOffset;
    vec2 b = aB * uScale + uOffset;
    vec2 d = b - a;
    float len = max(length(d), 1e-4);
    vec2 t = d / len;
    vec2 n = vec2(-t.y, t.x);
    float h = width * 0.5;
    float pad = h + uPixel;
    int vid = gl_VertexID;
    float cx = ((vid & 1) != 0) ? 1.0 : 0.0;
    float cy = ((vid & 2) != 0) ? 1.0 : -1.0;
    float along = (cx > 0.0) ? (len + pad) : -pad;
    float across = cy * pad;
    gl_Position = toClip(a + t * along + n * across);
    vLocal = vec2(along, across);
    vLength = len;
    vHalf = h;
    vDist = aDist * uScale;
    vStyle = stIdx;
}
"""

    const val LINE_FRAG = """#version 300 es
precision highp float;
in vec2 vLocal;
in float vLength;
in float vHalf;
in float vDist;
flat in int vStyle;

uniform float uPixel;
uniform sampler2D uLineStyles;

out vec4 outColor;

void main() {
    vec4 color = texelFetch(uLineStyles, ivec2(vStyle, 0), 0);
    vec4 meta = texelFetch(uLineStyles, ivec2(vStyle, 1), 0);
    float dash = meta.y;
    float gap = meta.z;
    float x = clamp(vLocal.x, 0.0, vLength);
    float d = length(vec2(vLocal.x - x, vLocal.y));
    float a = clamp((vHalf - d) / uPixel + 0.5, 0.0, 1.0);
    if (gap > 0.0) {
        float period = dash + gap;
        float phase = mod(vDist + x, period);
        a *= clamp((dash - phase) / uPixel + 0.5, 0.0, 1.0);
    }
    a *= color.a;
    outColor = vec4(color.rgb * a, a);
}
"""

    const val SPRITE_VERT = """#version 300 es
precision highp float;
layout(location = 0) in vec2 aAnchor;
layout(location = 1) in vec2 aOffset;
layout(location = 2) in vec2 aSize;
layout(location = 3) in vec2 aUv0;
layout(location = 4) in vec2 aUv1;
layout(location = 5) in vec4 aTint;

uniform vec2 uViewport;
uniform vec2 uOffset;
uniform float uScale;
uniform float uPixel;

out vec2 vUv;
out vec4 vTint;

vec4 toClip(vec2 screen) {
    return vec4(screen.x / uViewport.x * 2.0 - 1.0, 1.0 - screen.y / uViewport.y * 2.0, 0.0, 1.0);
}

void main() {
    int vid = gl_VertexID;
    vec2 c = vec2(((vid & 1) != 0) ? 1.0 : 0.0, ((vid & 2) != 0) ? 1.0 : 0.0);
    vec2 origin = aAnchor * uScale + uOffset + aOffset;
    origin = floor(origin / uPixel + 0.5) * uPixel;
    gl_Position = toClip(origin + c * aSize);
    vUv = mix(aUv0, aUv1, c);
    vTint = aTint;
}
"""

    const val SPRITE_FRAG = """#version 300 es
precision highp float;
in vec2 vUv;
in vec4 vTint;
uniform sampler2D uAtlas;
out vec4 outColor;

void main() {
    outColor = texture(uAtlas, vUv) * vTint;
}
"""

    const val QUAD_VERT = """#version 300 es
precision highp float;
uniform vec2 uViewport;
uniform vec2 uOffset;
uniform float uScale;
out vec2 vWorld;

vec4 toClip(vec2 screen) {
    return vec4(screen.x / uViewport.x * 2.0 - 1.0, 1.0 - screen.y / uViewport.y * 2.0, 0.0, 1.0);
}

void main() {
    int vid = gl_VertexID;
    vec2 c = vec2(((vid & 1) != 0) ? 1.0 : 0.0, ((vid & 2) != 0) ? 1.0 : 0.0);
    vec2 screen = c * uViewport;
    gl_Position = toClip(screen);
    vWorld = (screen - uOffset) / uScale;
}
"""

    const val OCEAN_FRAG = """#version 300 es
precision highp float;
in vec2 vWorld;
uniform vec2 uWorld;
out vec4 outColor;

void main() {
    vec2 w = vWorld / uWorld;
    vec2 p = (vec2(fract(w.x), w.y) - vec2(0.5, 0.45)) / 0.75;
    float t = clamp(length(p), 0.0, 1.0);
    vec3 c = mix(vec3(0.737, 0.827, 0.839), vec3(0.561, 0.694, 0.733), t);
    outColor = vec4(c, 1.0);
}
"""

    const val SHALLOWS_FRAG = """#version 300 es
precision highp float;
in vec2 vWorld;
uniform vec2 uWorld;
uniform sampler2D uTex;
out vec4 outColor;

void main() {
    vec2 uv = vWorld / uWorld;
    float a = (uv.y < 0.0 || uv.y > 1.0) ? 0.0 : texture(uTex, uv).r;
    vec3 c = vec3(0.839, 0.902, 0.894);
    outColor = vec4(c * a, a);
}
"""

    const val PAPER_FRAG = """#version 300 es
precision highp float;
in vec2 vWorld;
uniform vec2 uWorld;
out vec4 outColor;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 w = f * f * (3.0 - 2.0 * f);
    return mix(
        mix(hash(i), hash(i + vec2(1.0, 0.0)), w.x),
        mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), w.x),
        w.y
    );
}

void main() {
    vec2 p = vec2(fract(vWorld.x / uWorld.x) * uWorld.x, vWorld.y);
    float n = noise(p * 0.9) * 0.6 + noise(p * 0.11) * 0.4;
    float a = clamp(n - 0.35, 0.0, 1.0) * 0.16;
    outColor = vec4(vec3(0.35, 0.27, 0.12) * a, a);
}
"""

    fun compileProgram(vertSrc: String, fragSrc: String): Int {
        val vs = compileShader(GLES30.GL_VERTEX_SHADER, vertSrc)
        val fs = compileShader(GLES30.GL_FRAGMENT_SHADER, fragSrc)
        val prog = GLES30.glCreateProgram()
        GLES30.glAttachShader(prog, vs)
        GLES30.glAttachShader(prog, fs)
        GLES30.glLinkProgram(prog)
        val linkStatus = IntArray(1)
        GLES30.glGetProgramiv(prog, GLES30.GL_LINK_STATUS, linkStatus, 0)
        if (linkStatus[0] == 0) {
            val log = GLES30.glGetProgramInfoLog(prog)
            GLES30.glDeleteProgram(prog)
            error("GL link failed: $log")
        }
        GLES30.glDeleteShader(vs)
        GLES30.glDeleteShader(fs)
        return prog
    }

    private fun compileShader(type: Int, src: String): Int {
        val shader = GLES30.glCreateShader(type)
        GLES30.glShaderSource(shader, src)
        GLES30.glCompileShader(shader)
        val status = IntArray(1)
        GLES30.glGetShaderiv(shader, GLES30.GL_COMPILE_STATUS, status, 0)
        if (status[0] == 0) {
            val log = GLES30.glGetShaderInfoLog(shader)
            GLES30.glDeleteShader(shader)
            error("GL shader compile failed: $log")
        }
        return shader
    }
}
