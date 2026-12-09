"use strict";

// ---------------------------------------------------------------------------
//  gallery.js : 작품 배치, 조명, 장면 그리기
//
//  뒷벽   : 재귀 분할 | 계층 모델 | 무작위 점   (같은 규칙을 세 가지 방법으로)
//  왼쪽 벽 : 지난 작품 네 칸 (규칙을 바꿀 때 이전 그림을 옮겨 건다)
//  오른쪽 벽: 교재 원본 Gasket 한 쌍 (재귀 분할 | 무작위 점)
//  앞벽 앞 : 같은 규칙으로 만든 3D 조각 (받침대 위)
// ---------------------------------------------------------------------------

var PICTURE_Y = 1.75;        // 그림 중심 높이 (m)
var FRAME_DEPTH = 0.08;      // 액자 두께
var FRAME_BORDER = 0.10;     // 액자 테두리 폭
// 벽에서 떨어진 거리. 액자 앞면(0.080)보다 5 mm씩 앞에 두어 Z-fighting을 피한다
var LAYER_CANVAS = 0.085;
var LAYER_INK = 0.090;

var WALL_COLOR  = vec4( 0.84, 0.83, 0.80, 1.0 );
var FRAME_COLOR = vec4( 0.22, 0.16, 0.11, 1.0 );
var INK = vec4( 0.06, 0.17, 0.49, 1.0 );

// 칸 번호(0 ~ 8)별 색. 규칙이 바뀌어도 같은 자리의 칸은 같은 색이다
var PALETTE = [
    vec3( 0.06, 0.17, 0.49 ), vec3( 0.17, 0.48, 0.84 ), vec3( 0.00, 0.59, 0.53 ),
    vec3( 0.90, 0.49, 0.13 ), vec3( 0.45, 0.45, 0.45 ), vec3( 0.75, 0.22, 0.17 ),
    vec3( 0.56, 0.27, 0.68 ), vec3( 0.15, 0.68, 0.38 ), vec3( 0.83, 0.63, 0.09 )
];

var MODE_COLOR = 0, MODE_TEXTURE = 1, MODE_INK = 2;

var EXHIBITS = [
    { id: 1, kind: "recursive",   wall: "back",  u: -3.4,  size: 2.2 },
    { id: 2, kind: "hierarchy",   wall: "back",  u:  0.0,  size: 2.2 },
    { id: 3, kind: "chaos",       wall: "back",  u:  3.4,  size: 2.2 },
    { id: 4, kind: "snapshot",    wall: "left",  u:  2.85, size: 1.5, slot: 0 },
    { id: 5, kind: "snapshot",    wall: "left",  u:  0.95, size: 1.5, slot: 1 },
    { id: 6, kind: "snapshot",    wall: "left",  u: -0.95, size: 1.5, slot: 2 },
    { id: 7, kind: "snapshot",    wall: "left",  u: -2.85, size: 1.5, slot: 3 },
    { id: 8, kind: "gasketRec",   wall: "right", u: -1.6,  size: 2.0 },
    { id: 9, kind: "gasketChaos", wall: "right", u:  1.6,  size: 2.0 }
];

// 3D 조각: 앞벽 앞 받침대 위의 0.9 m 정육면체. 작품 번호 10 (색상으로 선택하기에 쓴다)
var SCULPTURE = { id: 10, kind: "sculpture", x: 0.0, z: 3.9, size: 0.9, base: 0.6, width: 1.1 };
var PEDESTAL_COLOR = vec4( 0.86, 0.85, 0.82, 1.0 );

function placeSculpture()
{
    var S = SCULPTURE;
    S.center = vec3( S.x, S.base + S.size / 2, S.z );
    // 조각 좌표 [0,1]^3 -> 세계. y축으로 180° 돌려 두면, 방 안쪽에서 볼 때 조각의 +x가 오른쪽,
    // +y가 위, +z가 관람객 쪽이 되어 앞면이 2D 그림과 같은 방향으로 보인다
    S.matrix = mult( translate( S.x, S.base, S.z ),
               mult( rotateY( 180 ), mult( scalem( S.size, S.size, S.size ), translate( -0.5, 0, -0.5 ) ) ) );
    S.pedestalMatrix = mult( translate( S.x, S.base / 2, S.z ), scalem( S.width, S.base, S.width ) );
    S.pose = { x: S.x, z: S.z - 3.3, yaw: 180 };
}

// 벽 위의 점 u에서 그림의 좌표계(x 오른쪽, y 위, z 방 안쪽)를 세계 좌표로 옮기는 행렬
function wallBase( wall, u )
{
    if ( wall === "back" ) return translate( u, PICTURE_Y, ROOM.zmin );
    if ( wall === "left" ) return mult( translate( ROOM.xmin, PICTURE_Y, u ), rotateY( 90 ) );
    return mult( translate( ROOM.xmax, PICTURE_Y, u ), rotateY( -90 ) );
}

function placeExhibits()
{
    EXHIBITS.forEach( function ( ex ) {
        var base = wallBase( ex.wall, ex.u );
        var s = ex.size, b = s + 2 * FRAME_BORDER;

        // 액자: 단위 정육면체를 (b, b, 두께)로 늘리고 뒷면이 벽에 닿게 둔다
        ex.frameMatrix = mult( base, mult( translate( 0, 0, FRAME_DEPTH / 2 ), scalem( b, b, FRAME_DEPTH ) ) );
        // 그림: 단위 정사각형을 s x s로 늘려 액자 앞면 바로 앞에 둔다
        ex.canvasMatrix = mult( base, mult( translate( -s / 2, -s / 2, LAYER_CANVAS ), scalem( s, s, 1 ) ) );
        ex.inkBase      = mult( base, mult( translate( -s / 2, -s / 2, LAYER_INK ),    scalem( s, s, 1 ) ) );

        // 클릭했을 때 서는 자리: 그림 앞, 그림 크기에 비례한 거리
        var d = 1.05 * s + 0.6;
        if ( ex.wall === "back" )      ex.pose = { x: ex.u, z: ROOM.zmin + d, yaw: 0 };
        else if ( ex.wall === "left" ) ex.pose = { x: ROOM.xmin + d, z: ex.u, yaw: -90 };
        else                           ex.pose = { x: ROOM.xmax - d, z: ex.u, yaw: 90 };
    });
    placeSculpture();
}


// ----- 조명: 그림마다 위에서 비추는 집중광 (08강 p.25) -----

var SPOTS = [];
var SPOT_CUTOFF = 34;        // 컷오프 각(도)
var SPOT_EXPONENT = 3.0;     // cos^e 감쇠

function addSpot( px, py, pz, tx, ty, tz )
{
    var d = normalize( vec3( tx - px, ty - py, tz - pz ) );
    SPOTS.push( { pos: vec4( px, py, pz, 1.0 ), dir: vec4( d[0], d[1], d[2], 0.0 ) } );
}

// 광원을 벽에서 2.6 m 떨어진 천장 높이에 두고 그림 중심보다 조금 아래를 겨눈다.
// 벽에 너무 가까우면 그림 위쪽 벽이 그림보다 밝아진다 (빛이 벽에 수직에 가깝게, 더 가까이서 닿기 때문)
var SPOT_HEIGHT = 3.45, SPOT_DISTANCE = 2.6, SPOT_AIM_Y = 1.45;

function initLights()
{
    [ -3.4, 0.0, 3.4 ].forEach( function ( u ) {
        addSpot( u, SPOT_HEIGHT, ROOM.zmin + SPOT_DISTANCE, u, SPOT_AIM_Y, ROOM.zmin );
    });
    // 왼쪽 벽은 작은 그림 네 장이라 광원 두 개가 두 장씩 비춘다 (네 개를 두면 원뿔이 겹쳐 하얗게 날아간다)
    [ 1.9, -1.9 ].forEach( function ( u ) {
        addSpot( ROOM.xmin + SPOT_DISTANCE, SPOT_HEIGHT, u, ROOM.xmin, SPOT_AIM_Y, u );
    });
    [ -1.6, 1.6 ].forEach( function ( u ) {
        addSpot( ROOM.xmax - SPOT_DISTANCE, SPOT_HEIGHT, u, ROOM.xmax, SPOT_AIM_Y, u );
    });
    // 3D 조각: 관람객 쪽 위 양옆에서 조각 가운데를 겨눈다. 앞면과 윗면, 양 옆면이 다르게 밝아진다
    var c = SCULPTURE.base + SCULPTURE.size / 2;
    [ -1.3, 1.3 ].forEach( function ( dx ) {
        addSpot( SCULPTURE.x + dx, SPOT_HEIGHT, SCULPTURE.z - 2.0, SCULPTURE.x, c, SCULPTURE.z );
    });
}

// 조명 계산은 눈 좌표에서 하므로 광원 위치와 방향에 뷰 행렬을 곱해서 보낸다.
// 위치는 w = 1, 방향은 w = 0이라 방향에는 이동이 섞이지 않는다
function setLights( view )
{
    var pos = [], dir = [];
    for ( var i = 0; i < SPOTS.length; ++i ) {
        var p = mult( view, SPOTS[i].pos );
        var d = mult( view, SPOTS[i].dir );
        pos.push( vec3( p[0], p[1], p[2] ) );
        dir.push( normalize( vec3( d[0], d[1], d[2] ) ) );
    }
    gl.useProgram( lit.program );
    gl.uniform3fv( lit.uSpotPos, flatten( pos ) );
    gl.uniform3fv( lit.uSpotDir, flatten( dir ) );
    gl.uniformMatrix4fv( lit.viewMatrix, false, flatten( view ) );
}


// ----- 메시 그리기 -----

var MAX_ATTRIBS = 8;

// 프로그램을 바꿀 때 앞에서 켜 둔 속성 배열이 남지 않게 모두 끈다
function disableAttribArrays()
{
    for ( var i = 0; i < MAX_ATTRIBS; ++i ) gl.disableVertexAttribArray( i );
}

function makeBuffer( data )
{
    var b = gl.createBuffer();
    gl.bindBuffer( gl.ARRAY_BUFFER, b );
    gl.bufferData( gl.ARRAY_BUFFER, data, gl.STATIC_DRAW );
    return b;
}

function uploadMesh( m )
{
    return {
        count: m.positions.length,
        position: makeBuffer( flatten( m.positions ) ), positionSize: 4,
        normal: makeBuffer( flatten( m.normals ) ),
        texcoord: makeBuffer( flatten( m.texcoords ) ),
        cell: null
    };
}

// 버퍼가 있으면 배열로 연결하고, 없으면 배열을 끄고 모든 정점에 같은 값을 준다
function attrib( loc, buffer, size, constant )
{
    if ( buffer ) {
        gl.bindBuffer( gl.ARRAY_BUFFER, buffer );
        gl.vertexAttribPointer( loc, size, gl.FLOAT, false, 0, 0 );
        gl.enableVertexAttribArray( loc );
    }
    else {
        gl.disableVertexAttribArray( loc );
        gl.vertexAttrib4fv( loc, constant );
    }
}

function bindMesh( mesh )
{
    attrib( lit.vPosition, mesh.position, mesh.positionSize, [ 0, 0, 0, 1 ] );
    attrib( lit.vNormal,   mesh.normal,   3, [ 0, 0, 1, 0 ] );   // 그림은 모두 +z(벽에서 방 안쪽)
    attrib( lit.vTexCoord, mesh.texcoord, 2, [ 0, 0, 0, 0 ] );
    attrib( lit.vCell,     mesh.cell,     1, [ -1, 0, 0, 0 ] );   // -1 = 칸 구분 없음
}

function setMaterial( mode, color, specular )
{
    gl.uniform1i( lit.uMode, mode );
    if ( color ) gl.uniform4fv( lit.uColor, flatten( color ) );
    gl.uniform1f( lit.uSpecular, specular );
}

function drawMesh( mesh, model, first, count )
{
    bindMesh( mesh );
    gl.uniformMatrix4fv( lit.modelMatrix, false, flatten( model ) );
    gl.drawArrays( gl.TRIANGLES, first || 0, count || mesh.count );
}

function bindTexture( tex )
{
    gl.activeTexture( gl.TEXTURE0 );
    gl.bindTexture( gl.TEXTURE_2D, tex );
}


// ----- 장면 -----

// pick이 true이면 고르기용으로 그린다 (작품 = 고유 색, 나머지 = 검정, 조명 없음)
function drawScene( pick )
{
    gl.useProgram( lit.program );
    disableAttribArrays();
    gl.uniform1i( lit.uPick, pick ? 1 : 0 );
    gl.uniform1i( lit.uColorCells, colorCells ? 1 : 0 );
    gl.uniform4f( lit.uPickColor, 0, 0, 0, 1 );

    // 방: 바닥(정점 0 ~ 5)은 체커보드 텍스처, 벽(6 ~ 29)은 단색
    bindTexture( floorTexture );
    setMaterial( MODE_TEXTURE, null, 0.15 );
    drawMesh( roomGPU, mat4(), 0, 6 );
    setMaterial( MODE_COLOR, WALL_COLOR, 0.05 );
    drawMesh( roomGPU, mat4(), 6, 24 );

    // 액자
    setMaterial( MODE_COLOR, FRAME_COLOR, 0.35 );
    for ( var i = 0; i < EXHIBITS.length; ++i ) drawMesh( boxGPU, EXHIBITS[i].frameMatrix );

    // 그림
    for ( i = 0; i < EXHIBITS.length; ++i ) {
        var ex = EXHIBITS[i];
        if ( pick ) gl.uniform4f( lit.uPickColor, ex.id / 255, 0, 0, 1 );
        drawPicture( ex, pick );
    }

    // 3D 조각과 받침대 (고를 때는 둘 다 조각의 번호로 칠한다)
    if ( pick ) gl.uniform4f( lit.uPickColor, SCULPTURE.id / 255, 0, 0, 1 );
    setMaterial( MODE_COLOR, PEDESTAL_COLOR, 0.10 );
    drawMesh( boxGPU, SCULPTURE.pedestalMatrix );
    drawSculpture();
    gl.uniform1i( lit.uPick, 0 );
}

// 조각 보기에서는 방과 그림 없이 조각만 그린다 (바탕은 그림의 종이 색)
function drawSculptureOnly()
{
    gl.useProgram( lit.program );
    disableAttribArrays();
    gl.uniform1i( lit.uPick, 0 );
    gl.uniform1i( lit.uColorCells, colorCells ? 1 : 0 );
    drawSculpture();
}

function drawSculpture()
{
    if ( !sculptureGPU || sculptureGPU.count === 0 ) return;
    setMaterial( MODE_INK, null, 0.25 );
    drawMesh( sculptureGPU, SCULPTURE.matrix );
}

function drawPicture( ex, pick )
{
    var tex = pictureTexture( ex );
    if ( tex ) {
        bindTexture( tex );
        setMaterial( MODE_TEXTURE, null, 0.05 );
    }
    else {
        setMaterial( MODE_COLOR, PAPER, 0.05 );
    }
    drawMesh( pictureGPU, ex.canvasMatrix );
    if ( pick ) return;   // 고를 때는 바탕 사각형만 있으면 된다

    if ( ex.kind === "recursive" ) {
        setMaterial( MODE_INK, null, 0.05 );
        drawMesh( recursiveGPU, mult( ex.inkBase, fitMatrix( Rule.fit ) ) );
    }
    else if ( ex.kind === "hierarchy" ) {
        drawHierarchy( ex );
    }
    else if ( ex.kind === "gasketRec" ) {
        setMaterial( MODE_INK, null, 0.05 );
        drawMesh( gasketGPU, mult( ex.inkBase, fitMatrix( GASKET_FIT ) ) );
    }
}

// 텍스처를 입히는 작품이면 그 텍스처, 아니면 null (바탕을 종이 색으로 칠한다)
function pictureTexture( ex )
{
    if ( ex.kind === "chaos" )       return colorCells ? carpetCanvas.color : carpetCanvas.mono;
    if ( ex.kind === "gasketChaos" ) return colorCells ? gasketCanvas.color : gasketCanvas.mono;
    if ( ex.kind === "snapshot" && snapshots[ ex.slot ].meta ) return snapshots[ ex.slot ].tex;
    return null;
}


// ---------------------------------------------------------------------------
//  계층 모델 (12강 p.28 ~ 37 스택 기반 순회)
//
//  단위 정사각형 하나(심볼)를 인스턴스 변환으로 mⁿ번 그린다. 노드마다 자식 목록이 모두 같은
//  DAG(12강 p.10)라서, 노드를 따로 만들지 않고 규칙의 행렬 목록 Rule.mats를 자식으로 쓴다.
//  부모의 행렬을 스택에 넣고(push), 자식의 행렬을 오른쪽에 곱해 내려간 뒤, 돌아오면 꺼낸다(pop).
//  매 프레임 순회하므로 비틀기 각만 바꾸면 다음 프레임에 바로 반영된다.
// ---------------------------------------------------------------------------

var hierStack = [];
var hierMatrix;
var hierLevel = 4;

function drawHierarchy( ex )
{
    var t0 = performance.now();
    hierLevel = Math.min( recursionLevel, HIER_MAX_LEVEL );
    bindMesh( pictureGPU );
    setMaterial( MODE_INK, null, 0.05 );

    hierMatrix = mult( ex.inkBase, fitMatrix( Rule.fit ) );
    hierDraws = 0;
    traverse( hierLevel, -1 );
    traverseMs = 0.9 * traverseMs + 0.1 * ( performance.now() - t0 );
}

function traverse( level, top )
{
    if ( level === 0 ) {
        gl.uniformMatrix4fv( lit.modelMatrix, false, flatten( hierMatrix ) );
        gl.drawArrays( gl.TRIANGLES, 0, 6 );
        hierDraws++;
        return;
    }
    for ( var i = 0; i < Rule.mats.length; ++i ) {
        // 가장 큰 칸에서 정한 칸 번호를 정점 속성 상수로 준다 (칸별 색)
        if ( top < 0 ) gl.vertexAttrib1f( lit.vCell, Rule.cells[i] );

        hierStack.push( hierMatrix );
        hierMatrix = mult( hierMatrix, Rule.mats[i] );
        traverse( level - 1, ( top < 0 ) ? Rule.cells[i] : top );
        hierMatrix = hierStack.pop();
    }
}
