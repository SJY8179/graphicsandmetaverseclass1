"use strict";

// ---------------------------------------------------------------------------
//  canvas.js : 오프스크린 캔버스 (11강 프레임 버퍼 객체, 텍스쳐로 렌더링)
//
//  무작위 점을 화면이 아니라 512 x 512 텍스처에 찍는다. 텍스처를 지우지 않으므로 점이
//  계속 쌓이고, 전시실에서는 이 텍스처를 그림 사각형에 입혀 벽에 건다.
//  - 매 프레임 새로 만든 점(2,000개)만 그리면 된다. 버퍼도 한 프레임 분량이면 충분하다.
//  - 멀리서 볼 때는 밉맵이 여러 텍셀을 평균해 무늬가 깨지지 않는다 (09강 p.63).
//  - 같은 점을 단색 캔버스와 칸별 색 캔버스에 함께 찍어 두고, C 키로 바로 바꿔 본다.
// ---------------------------------------------------------------------------

var CANVAS_SIZE = 512;      // 점 40만 개가 카펫 부분(약 10만 픽셀)을 평균 4번씩 덮는 크기
var BATCH = 2000;           // 한 프레임에 찍는 점 수
var BURST = 20000;          // 비틀기를 바꾸는 동안에는 한 번에 이만큼 찍어 모양을 바로 보여 준다
var PAPER = vec4( 0.96, 0.95, 0.91, 1.0 );

var framebuffer;            // 하나만 만들고, 그릴 텍스처를 그때그때 붙인다 (11강 p.36)
var pointBuffer, cellBuffer, unitSquareBuffer;
var pointData = new Float32Array( 2 * BURST );
var cellData = new Float32Array( BURST );
var useMipmap = true;

function initCanvasResources()
{
    framebuffer = gl.createFramebuffer();

    // 점 버퍼는 한 번에 찍을 수 있는 최대 개수만큼만 미리 잡아 두고 bufferSubData로 덮어쓴다
    pointBuffer = gl.createBuffer();
    gl.bindBuffer( gl.ARRAY_BUFFER, pointBuffer );
    gl.bufferData( gl.ARRAY_BUFFER, pointData.byteLength, gl.DYNAMIC_DRAW );

    cellBuffer = gl.createBuffer();
    gl.bindBuffer( gl.ARRAY_BUFFER, cellBuffer );
    gl.bufferData( gl.ARRAY_BUFFER, cellData.byteLength, gl.DYNAMIC_DRAW );

    // 캔버스 복사용 사각형 (0,0) ~ (1,1)
    unitSquareBuffer = gl.createBuffer();
    gl.bindBuffer( gl.ARRAY_BUFFER, unitSquareBuffer );
    gl.bufferData( gl.ARRAY_BUFFER, flatten( [ vec2( 0, 0 ), vec2( 1, 0 ), vec2( 1, 1 ),
                                               vec2( 0, 0 ), vec2( 1, 1 ), vec2( 0, 1 ) ] ), gl.STATIC_DRAW );
}

// 11강 p.9: 내용이 빈(null) 텍스처를 만들고 FBO에 붙여 그 위에 그린다
function createCanvasTexture()
{
    var tex = gl.createTexture();
    gl.bindTexture( gl.TEXTURE_2D, tex );
    gl.texImage2D( gl.TEXTURE_2D, 0, gl.RGBA, CANVAS_SIZE, CANVAS_SIZE, 0, gl.RGBA, gl.UNSIGNED_BYTE, null );
    gl.texParameteri( gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE );
    gl.texParameteri( gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE );
    setCanvasFilter( tex );
    clearCanvasTexture( tex );
    return tex;
}

// 밉맵을 끄면 가장 가까운 텍셀 하나만 읽는다 (09강 p.64의 point sampling)
function setCanvasFilter( tex )
{
    gl.bindTexture( gl.TEXTURE_2D, tex );
    gl.texParameteri( gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, useMipmap ? gl.LINEAR_MIPMAP_LINEAR : gl.NEAREST );
    gl.texParameteri( gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR );
}

function bindCanvas( tex )
{
    gl.bindFramebuffer( gl.FRAMEBUFFER, framebuffer );
    gl.framebufferTexture2D( gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0 );
    gl.viewport( 0, 0, CANVAS_SIZE, CANVAS_SIZE );
}

function unbindCanvas()
{
    gl.bindFramebuffer( gl.FRAMEBUFFER, null );
    gl.viewport( 0, 0, canvas.width, canvas.height );
}

function refreshMipmap( tex )
{
    gl.bindTexture( gl.TEXTURE_2D, tex );
    gl.generateMipmap( gl.TEXTURE_2D );
}

function clearCanvasTexture( tex )
{
    bindCanvas( tex );
    gl.clearColor( PAPER[0], PAPER[1], PAPER[2], 1.0 );
    gl.clear( gl.COLOR_BUFFER_BIT );
    unbindCanvas();
    refreshMipmap( tex );
}

// 캔버스를 읽어 잉크가 있는 픽셀을 1로 표시한다 (상자 세기 차원 측정용)
function readInk( tex )
{
    var px = new Uint8Array( 4 * CANVAS_SIZE * CANVAS_SIZE );
    bindCanvas( tex );
    gl.readPixels( 0, 0, CANVAS_SIZE, CANVAS_SIZE, gl.RGBA, gl.UNSIGNED_BYTE, px );
    unbindCanvas();

    var ink = new Uint8Array( CANVAS_SIZE * CANVAS_SIZE );
    for ( var i = 0; i < ink.length; ++i ) ink[i] = ( px[ 4 * i ] < 128 ) ? 1 : 0;   // 남색 잉크는 R이 작다
    return ink;
}


// ---------------------------------------------------------------------------
//  무작위 점 캔버스: 점 생성기(CarpetChaos, GasketChaos) + 텍스처 두 장
// ---------------------------------------------------------------------------

function ChaosCanvas( generator, maxPoints, fitOf )
{
    this.gen = generator;
    this.maxPoints = maxPoints;
    this.fitOf = fitOf;                    // 프랙탈 좌표를 캔버스에 맞추는 값을 돌려주는 함수
    this.mono = createCanvasTexture();     // 단색
    this.color = createCanvasTexture();    // 칸별 색
}

ChaosCanvas.prototype.reset = function ()
{
    this.gen.reset();
    clearCanvasTexture( this.mono );
    clearCanvasTexture( this.color );
};

ChaosCanvas.prototype.full = function ()
{
    return this.gen.total >= this.maxPoints;
};

ChaosCanvas.prototype.addPoints = function ( n )
{
    n = Math.min( n, this.maxPoints - this.gen.total, BURST );
    if ( n <= 0 ) return 0;

    for ( var i = 0; i < n; ++i ) {
        cellData[i] = this.gen.step( true );
        pointData[ 2 * i ] = this.gen.x;
        pointData[ 2 * i + 1 ] = this.gen.y;
    }

    gl.useProgram( pts.program );
    disableAttribArrays();

    gl.bindBuffer( gl.ARRAY_BUFFER, pointBuffer );
    gl.bufferSubData( gl.ARRAY_BUFFER, 0, pointData.subarray( 0, 2 * n ) );
    gl.vertexAttribPointer( pts.vPoint, 2, gl.FLOAT, false, 0, 0 );
    gl.enableVertexAttribArray( pts.vPoint );

    gl.bindBuffer( gl.ARRAY_BUFFER, cellBuffer );
    gl.bufferSubData( gl.ARRAY_BUFFER, 0, cellData.subarray( 0, n ) );
    gl.vertexAttribPointer( pts.vCell, 1, gl.FLOAT, false, 0, 0 );
    gl.enableVertexAttribArray( pts.vCell );

    var fit = this.fitOf();
    gl.uniform4f( pts.uFit, fit.scale, fit.cx, fit.cy, 0.0 );

    // FBO에는 깊이 버퍼가 없다. 점은 순서대로 덮어 그리면 된다
    gl.disable( gl.DEPTH_TEST );
    bindCanvas( this.mono );
    gl.uniform1i( pts.uColorCells, 0 );
    gl.drawArrays( gl.POINTS, 0, n );

    bindCanvas( this.color );
    gl.uniform1i( pts.uColorCells, 1 );
    gl.drawArrays( gl.POINTS, 0, n );

    unbindCanvas();
    gl.enable( gl.DEPTH_TEST );

    // 밉맵은 지금 그림에 입혀진 쪽만 다시 만든다. 다른 쪽은 C 키로 바꿀 때 만든다
    refreshMipmap( colorCells ? this.color : this.mono );
    this.staleMipmap = true;
    return n;
};

// C 키로 단색/칸별 색을 바꾼 직후, 새로 보이는 텍스처의 밉맵을 최신으로 맞춘다
ChaosCanvas.prototype.syncMipmap = function ()
{
    if ( !this.staleMipmap ) return;
    refreshMipmap( colorCells ? this.color : this.mono );
};


// ---------------------------------------------------------------------------
//  지난 작품 걸기: 지금 캔버스를 다른 텍스처로 옮겨 그린다 (텍스쳐로 렌더링)
//  11강 p.16의 두 번째 프로그램처럼, 원본 텍스처를 입힌 사각형을 새 텍스처에 그린다.
//  오른쪽 아래 여백에는 어떤 규칙의 그림인지 3x3 표시를 작게 남긴다.
// ---------------------------------------------------------------------------

function copyCanvas( src, dst, cells )
{
    gl.useProgram( cpy.program );
    disableAttribArrays();
    gl.bindBuffer( gl.ARRAY_BUFFER, unitSquareBuffer );
    gl.vertexAttribPointer( cpy.vPosition, 2, gl.FLOAT, false, 0, 0 );
    gl.enableVertexAttribArray( cpy.vPosition );

    gl.disable( gl.DEPTH_TEST );
    bindCanvas( dst );

    gl.activeTexture( gl.TEXTURE0 );
    gl.bindTexture( gl.TEXTURE_2D, src );
    gl.uniform1i( cpy.uTexture, 0 );
    gl.uniform1i( cpy.uSolid, 0 );
    gl.uniform4f( cpy.uRect, 0, 0, 1, 1 );
    gl.drawArrays( gl.TRIANGLES, 0, 6 );

    gl.uniform1i( cpy.uSolid, 1 );
    var size = 0.016, x0 = 0.988 - 3 * size, y0 = 0.010;
    for ( var cell = 0; cell < 9; ++cell ) {
        var on = cells.indexOf( cell ) >= 0;
        gl.uniform4fv( cpy.uSolidColor, flatten( on ? INK : vec4( 0.80, 0.81, 0.84, 1.0 ) ) );
        var x = x0 + cellCol( cell ) * size, y = y0 + cellRow( cell ) * size;
        gl.uniform4f( cpy.uRect, x + 0.002, y + 0.002, x + size - 0.002, y + size - 0.002 );
        gl.drawArrays( gl.TRIANGLES, 0, 6 );
    }

    unbindCanvas();
    gl.enable( gl.DEPTH_TEST );
    refreshMipmap( dst );
}

function toggleMipmap()
{
    useMipmap = !useMipmap;
    var list = [ carpetCanvas.mono, carpetCanvas.color, gasketCanvas.mono, gasketCanvas.color ];
    for ( var i = 0; i < snapshots.length; ++i ) list.push( snapshots[i].tex );
    for ( i = 0; i < list.length; ++i ) setCanvasFilter( list[i] );
}
