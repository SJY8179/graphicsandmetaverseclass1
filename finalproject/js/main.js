"use strict";

// ---------------------------------------------------------------------------
//  기말 프로젝트 : 프랙탈 가상 전시실
//
//  main.js : 초기화, 화면 조작(UI, 키보드, 마우스), 렌더링 루프, 계측 표시
//  파일 구성
//      fractal.js  규칙과 계산 (WebGL 없음)       room.js     방, 액자, 그림 기하
//      camera.js   1인칭 카메라, 시점 프리셋     canvas.js   오프스크린 캔버스 (FBO)
//      gallery.js  작품 배치, 조명, 장면 그리기   picking.js  색상으로 선택하기
// ---------------------------------------------------------------------------

var canvas;
var gl;

// shader 프로그램과 변수 위치
var lit = {}, pts = {}, cpy = {};

// GPU에 올린 기하
var roomGPU, boxGPU, pictureGPU, recursiveGPU, gasketGPU, sculptureGPU;
var sculptInfo = { level: 0, m: 0, cubes: 0, faces: 0, matches: false, ms: 0 };
var floorTexture;

// 무작위 점 캔버스와 지난 작품
var carpetCanvas, gasketCanvas;
var snapshots = [];             // { tex, meta }
var nextSlot = 0;
var lastHungKey = "";

var MAX_POINTS = 400000;        // 무작위 Carpet은 40만 점에서 멈춘다 (제안서와 같음)
var GASKET_POINTS = 200000;
var GASKET_LEVEL = 6;
var MAX_LEVEL = 6;
var HIER_MAX_LEVEL = 4;         // 계층 모델은 매 프레임 순회하므로 4단계(잎 4,096개)까지만
var LIVE_REBUILD_LIMIT = 250000; // 비틀기 슬라이더를 움직이는 동안 정점이 이보다 많으면 손을 뗄 때 다시 만든다
var HANG_MIN = 100000;          // 규칙을 바꿀 때 이만큼 이상 찍힌 그림만 옆 벽에 건다

var recursionLevel = 5;
var colorCells = false;
var autoTwist = false;
var recursiveStale = false;
var pendingBurst = 0;

var rebuildMs = 0, traverseMs = 0, hierDraws = 0;
var keys = {};
var selected = null;
var drag = null;
var lastTime = 0, fps = 60, frameMs = 0, hudTimer = 1;
var viewMatrix, projectionMatrix;

window.onload = function init()
{
    canvas = document.getElementById( "gl-canvas" );

    gl = WebGLUtils.setupWebGL( canvas );
    if ( !gl ) { alert( "WebGL isn't available" ); return; }

    initPrograms();
    initGeometry();
    initFloorTexture();
    initCanvasResources();
    initLights();
    placeExhibits();

    setRule( RULE_PRESETS.carpet.cells, 0 );
    recursiveGPU = { count: 0, position: gl.createBuffer(), positionSize: 2, normal: null, texcoord: null, cell: gl.createBuffer() };
    rebuildRecursive();
    sculptureGPU = { count: 0, position: gl.createBuffer(), positionSize: 3, normal: gl.createBuffer(), texcoord: null, cell: gl.createBuffer() };
    rebuildSculpture();

    var g = buildGasket( GASKET_LEVEL );
    gasketGPU = { count: g.count, position: makeBuffer( g.positions ), positionSize: 2,
                  normal: null, texcoord: null, cell: makeBuffer( g.cells ) };

    carpetCanvas = new ChaosCanvas( new CarpetChaos(), MAX_POINTS, function () { return Rule.fit; } );
    gasketCanvas = new ChaosCanvas( new GasketChaos(), GASKET_POINTS, function () { return GASKET_FIT; } );
    for ( var i = 0; i < 4; ++i ) snapshots.push( { tex: createCanvasTexture(), meta: null } );

    gl.enable( gl.DEPTH_TEST );

    setupUI();
    resize();
    window.addEventListener( "resize", resize );
    requestAnimFrame( render );
};


// ---------------------------------------------------------------------------
//  초기화
// ---------------------------------------------------------------------------

function locations( obj, program, attributes, uniforms )
{
    obj.program = program;
    attributes.forEach( function ( a ) { obj[a] = gl.getAttribLocation( program, a ); } );
    uniforms.forEach( function ( u ) { obj[u] = gl.getUniformLocation( program, u ); } );
}

function initPrograms()
{
    locations( lit, initShaders( gl, "lit-vertex", "lit-fragment" ),
        [ "vPosition", "vNormal", "vTexCoord", "vCell" ],
        [ "modelMatrix", "viewMatrix", "projectionMatrix", "uColorCells", "uPalette", "uInk",
          "uMode", "uColor", "uTexture", "uSpotPos", "uSpotDir", "uSpotCutoff", "uSpotExponent",
          "uLightColor", "uAmbient", "uSpecular", "uShininess", "uPick", "uPickColor" ] );

    locations( pts, initShaders( gl, "point-vertex", "point-fragment" ),
        [ "vPoint", "vCell" ], [ "uFit", "uColorCells", "uPalette", "uInk" ] );

    locations( cpy, initShaders( gl, "copy-vertex", "copy-fragment" ),
        [ "vPosition" ], [ "uRect", "uTexture", "uSolid", "uSolidColor" ] );

    // 바뀌지 않는 값은 처음에 한 번만 보낸다
    var ink = vec3( INK[0], INK[1], INK[2] );

    gl.useProgram( lit.program );
    gl.uniform3fv( lit.uPalette, flatten( PALETTE ) );
    gl.uniform3fv( lit.uInk, flatten( ink ) );
    gl.uniform1i( lit.uTexture, 0 );
    gl.uniform1f( lit.uSpotCutoff, Math.cos( radians( SPOT_CUTOFF ) ) );
    gl.uniform1f( lit.uSpotExponent, SPOT_EXPONENT );
    gl.uniform3f( lit.uLightColor, 1.20, 1.14, 1.03 );     // 약간 따뜻한 전시 조명
    gl.uniform3f( lit.uAmbient, 0.30, 0.30, 0.32 );
    gl.uniform1f( lit.uShininess, 30.0 );

    gl.useProgram( pts.program );
    gl.uniform3fv( pts.uPalette, flatten( PALETTE ) );
    gl.uniform3fv( pts.uInk, flatten( ink ) );
}

function initGeometry()
{
    roomGPU = uploadMesh( buildRoom() );
    boxGPU = uploadMesh( buildBox() );
    pictureGPU = uploadMesh( buildPicture() );
}

// 바닥: 64 x 64 체커보드를 REPEAT로 반복. 멀리 있는 바닥이 깨지지 않게 밉맵도 만든다
function initFloorTexture()
{
    var image = checkerboardImage( 64, 8, [ 150, 140, 125 ], [ 118, 109, 96 ] );
    floorTexture = gl.createTexture();
    gl.bindTexture( gl.TEXTURE_2D, floorTexture );
    gl.texImage2D( gl.TEXTURE_2D, 0, gl.RGBA, 64, 64, 0, gl.RGBA, gl.UNSIGNED_BYTE, image );
    gl.generateMipmap( gl.TEXTURE_2D );
    gl.texParameteri( gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT );
    gl.texParameteri( gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT );
    gl.texParameteri( gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR );
    gl.texParameteri( gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR );
}

// 04강 onresize: 창 크기가 바뀌면 캔버스 해상도와 투영 행렬의 종횡비를 함께 바꾼다
function resize()
{
    var dpr = Math.min( window.devicePixelRatio || 1, 2 );
    canvas.width = Math.floor( window.innerWidth * dpr );
    canvas.height = Math.floor( window.innerHeight * dpr );
    gl.viewport( 0, 0, canvas.width, canvas.height );

    projectionMatrix = perspective( 50, canvas.width / canvas.height, 0.2, 40 );
    gl.useProgram( lit.program );
    gl.uniformMatrix4fv( lit.projectionMatrix, false, flatten( projectionMatrix ) );
}


// ---------------------------------------------------------------------------
//  규칙이 바뀔 때
// ---------------------------------------------------------------------------

function rebuildRecursive()
{
    var t0 = performance.now();
    var data = buildSubdivision( recursionLevel );

    gl.bindBuffer( gl.ARRAY_BUFFER, recursiveGPU.position );
    gl.bufferData( gl.ARRAY_BUFFER, data.positions, gl.STATIC_DRAW );
    gl.bindBuffer( gl.ARRAY_BUFFER, recursiveGPU.cell );
    gl.bufferData( gl.ARRAY_BUFFER, data.cells, gl.STATIC_DRAW );
    recursiveGPU.count = data.count;

    rebuildMs = performance.now() - t0;
    recursiveStale = false;
}

// 3D 조각: 칸이나 단계가 바뀔 때만 다시 만든다 (비틀기는 쓰지 않는다)
function rebuildSculpture()
{
    var t0 = performance.now();
    var s = buildSculpture( recursionLevel );

    gl.bindBuffer( gl.ARRAY_BUFFER, sculptureGPU.position );
    gl.bufferData( gl.ARRAY_BUFFER, s.positions, gl.STATIC_DRAW );
    gl.bindBuffer( gl.ARRAY_BUFFER, sculptureGPU.normal );
    gl.bufferData( gl.ARRAY_BUFFER, s.normals, gl.STATIC_DRAW );
    gl.bindBuffer( gl.ARRAY_BUFFER, sculptureGPU.cell );
    gl.bufferData( gl.ARRAY_BUFFER, s.cells, gl.STATIC_DRAW );
    sculptureGPU.count = s.count;

    sculptInfo = { level: s.level, m: s.m, cubes: s.cubes, faces: s.faces, matches: s.matches,
                   ms: performance.now() - t0 };
}

// 3x3 칸을 바꿀 때: 지금 그림을 옆 벽에 걸고, 세 전시물을 새 규칙으로 다시 시작한다
function applyCells( cells )
{
    if ( cells.length === 0 ) return;           // 칸이 하나도 없으면 그릴 것이 없다
    if ( carpetCanvas.gen.total >= HANG_MIN ) hangCurrent();

    setRule( cells, Rule.twist );
    rebuildRecursive();
    rebuildSculpture();
    carpetCanvas.reset();
    updateRuleUI();
}

// 비틀기: live가 true이면 슬라이더를 움직이는 중(input), false이면 손을 뗀 뒤(change)
function setTwist( twist, live )
{
    setRule( Rule.cells, twist );

    var vertices = 6 * Math.pow( Rule.cells.length, recursionLevel );
    if ( !live || vertices <= LIVE_REBUILD_LIMIT ) rebuildRecursive();
    else recursiveStale = true;

    carpetCanvas.reset();
    if ( live ) pendingBurst = BURST;           // 2,000점으로는 모양이 안 보이므로 한 번에 2만 점
    updateRuleUI();
}

function setLevel( n )
{
    n = Math.max( 1, Math.min( MAX_LEVEL, n ) );
    if ( n === recursionLevel ) return;
    recursionLevel = n;
    rebuildRecursive();
    rebuildSculpture();
    updateRuleUI();
}

// 지금 무작위 점 그림을 왼쪽 벽의 다음 칸으로 옮겨 건다. 네 칸이 차면 가장 오래된 것부터 바꾼다
function hangCurrent()
{
    var key = Rule.cells.join() + "/" + Math.round( Rule.twist ) + "/" + colorCells;
    if ( key === lastHungKey || carpetCanvas.gen.total === 0 ) return;

    var slot = snapshots[ nextSlot ];
    copyCanvas( colorCells ? carpetCanvas.color : carpetCanvas.mono, slot.tex, Rule.cells );
    slot.meta = {
        name: ruleName(),
        m: Rule.cells.length,
        twist: Math.round( Rule.twist ),
        points: carpetCanvas.gen.total,
        cover: carpetCanvas.gen.coverage(),
        dim: boxDimension( readInk( carpetCanvas.mono ), CANVAS_SIZE ).dim
    };
    nextSlot = ( nextSlot + 1 ) % snapshots.length;
    lastHungKey = key;
}

function resetCanvases()
{
    carpetCanvas.reset();
    gasketCanvas.reset();
    lastHungKey = "";
}

function toggleColor()
{
    colorCells = !colorCells;
    carpetCanvas.syncMipmap();
    gasketCanvas.syncMipmap();
    updateRuleUI();
}

function toggleAutoTwist()
{
    autoTwist = !autoTwist;
    if ( !autoTwist ) setTwist( Rule.twist, false );   // 멈추면 정점을 끝까지 다시 만들고 점을 새로 쌓는다
    updateRuleUI();
}

// 1만 / 5만 / 10만 / 40만 점이 되면 그 순간의 캔버스로 상자 세기 차원을 잰다
function measureMilestones()
{
    var records = carpetCanvas.gen.records;
    for ( var i = 0; i < records.length; ++i ) {
        if ( records[i].dim === null ) {
            records[i].dim = boxDimension( readInk( carpetCanvas.mono ), CANVAS_SIZE ).dim;
        }
    }
}


// ---------------------------------------------------------------------------
//  성능 측정 (B 키)
//  ① 무작위 점을 처음부터 다시 찍는 동안(0 → 40만 점), ② 다 찍은 뒤 3초, ③ 자동 비틀기 5초
//  세 구간에서 프레임 간격과 자바스크립트 시간을 기록해 계측 창에 표로 보여 준다.
//  구간마다 첫 프레임은 앞 구간에서 넘어오는 작업이 섞이므로 빼고 계산한다.
// ---------------------------------------------------------------------------

var bench = null;
var BENCH_PHASES = [ "점 찍는 중 (0 → 40만)", "40만 점 이후 3초", "자동 비틀기 5초" ];

function startBenchmark()
{
    if ( bench ) return;
    hideInfo();
    autoTwist = false;
    setTwist( 0, false );           // 비틀기를 0으로 되돌리고 재귀 분할 정점을 다시 만든다
    resetCanvases();                // 무작위 점은 처음부터
    bench = { phase: 0, t: 0, frames: [ [], [], [] ] };
    updateRuleUI();
}

function benchFrame( rawDt, jsMs )
{
    var b = bench;
    b.frames[ b.phase ].push( [ rawDt * 1000, jsMs ] );
    b.t += rawDt;
    if ( b.phase === 0 && carpetCanvas.full() ) { b.phase = 1; b.t = 0; }
    else if ( b.phase === 1 && b.t >= 3 ) { b.phase = 2; b.t = 0; autoTwist = true; }
    else if ( b.phase === 2 && b.t >= 5 ) finishBenchmark();
}

function finishBenchmark()
{
    var rows = bench.frames.map( function ( f, i ) {
        var n = 0, dtSum = 0, jsSum = 0, worst = 0;
        for ( var k = 1; k < f.length; ++k ) {
            n++;
            dtSum += f[k][0];
            jsSum += f[k][1];
            worst = Math.max( worst, f[k][0] );
        }
        return { name: BENCH_PHASES[i], frames: n, fps: 1000 * n / dtSum, js: jsSum / n, worst: worst };
    });
    bench = null;
    autoTwist = false;
    setTwist( 0, false );

    var ext = gl.getExtension( "WEBGL_debug_renderer_info" );
    var renderer = ext ? gl.getParameter( ext.UNMASKED_RENDERER_WEBGL ) : gl.getParameter( gl.RENDERER );
    var html = "<b>성능 측정 결과</b> · " + renderer + "<br>캔버스 " + canvas.width + "×" + canvas.height +
               " (devicePixelRatio " + ( window.devicePixelRatio || 1 ) + ")" +
               "<table id='benchTable'><tr><th>구간</th><th>프레임</th><th>평균 FPS</th><th>JS ms</th><th>가장 긴 프레임</th></tr>";
    rows.forEach( function ( r ) {
        html += "<tr><td>" + r.name + "</td><td>" + r.frames + "</td><td>" + r.fps.toFixed( 1 ) + "</td><td>" +
                r.js.toFixed( 2 ) + "</td><td>" + r.worst.toFixed( 1 ) + " ms</td></tr>";
    });
    document.getElementById( "benchText" ).innerHTML = html + "</table>";
    console.table( rows );
    updateRuleUI();
}


// ---------------------------------------------------------------------------
//  렌더링
// ---------------------------------------------------------------------------

function render( now )
{
    now = now || performance.now();
    var rawDt = lastTime ? ( now - lastTime ) / 1000 : 1 / 60;   // 실제 프레임 간격 (성능 측정용)
    var dt = Math.min( rawDt, 0.1 );                              // 이동 계산에는 너무 긴 간격을 자른다
    lastTime = now;
    var t0 = performance.now();

    if ( Inspect.on ) updateInspect( dt );      // 조각 보기에서는 걷지 않고 투영 전환과 회전만 보간한다
    else updateCamera( dt, keys );
    if ( autoTwist ) setTwist( ( Rule.twist + 20 * dt ) % 360, true );

    // 무작위 점: 한 프레임에 2,000개씩 캔버스 텍스처에 더 찍는다
    if ( !carpetCanvas.full() ) {
        carpetCanvas.addPoints( pendingBurst || BATCH );
        pendingBurst = 0;
        measureMilestones();
    }
    if ( !gasketCanvas.full() ) gasketCanvas.addPoints( BATCH );

    gl.bindFramebuffer( gl.FRAMEBUFFER, null );
    gl.viewport( 0, 0, canvas.width, canvas.height );
    gl.useProgram( lit.program );

    if ( Inspect.on ) {
        // 조각 보기: 종이 색 바탕에 조각만. 정사영이면 앞면만 남아 2D 그림과 같아진다
        gl.clearColor( PAPER[0], PAPER[1], PAPER[2], 1.0 );
        gl.clear( gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT );
        var cam = inspectCamera( canvas.width / canvas.height );
        viewMatrix = cam.view;
        gl.uniformMatrix4fv( lit.projectionMatrix, false, flatten( cam.projection ) );
        setLights( viewMatrix );
        drawSculptureOnly();
    }
    else {
        // 전시실
        gl.clearColor( 0.08, 0.08, 0.09, 1.0 );
        gl.clear( gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT );
        viewMatrix = cameraViewMatrix();
        gl.uniformMatrix4fv( lit.projectionMatrix, false, flatten( projectionMatrix ) );
        setLights( viewMatrix );
        drawScene( false );
    }

    var jsMs = performance.now() - t0;
    frameMs = 0.9 * frameMs + 0.1 * jsMs;
    fps = 0.9 * fps + 0.1 * ( 1 / dt );
    if ( bench ) benchFrame( rawDt, jsMs );
    hudTimer += dt;
    if ( hudTimer > 0.25 ) {
        hudTimer = 0;
        updateHUD();
    }
    requestAnimFrame( render );
}


// ---------------------------------------------------------------------------
//  화면 조작
// ---------------------------------------------------------------------------

function setupUI()
{
    var gridButtons = document.querySelectorAll( "#ruleGrid button" );
    for ( var i = 0; i < gridButtons.length; ++i ) {
        gridButtons[i].onclick = function () {
            var cell = parseInt( this.getAttribute( "data-cell" ) );
            var cells = Rule.cells.slice();
            var at = cells.indexOf( cell );
            if ( at >= 0 ) cells.splice( at, 1 ); else cells.push( cell );
            applyCells( cells );
            this.blur();
        };
    }

    var presetButtons = document.querySelectorAll( "#presets button" );
    for ( i = 0; i < presetButtons.length; ++i ) {
        presetButtons[i].onclick = function () {
            applyCells( RULE_PRESETS[ this.getAttribute( "data-preset" ) ].cells );
            this.blur();
        };
    }

    // 슬라이더를 움직이는 동안(input)은 계층 모델과 무작위 점이 바로 따라오고,
    // 손을 떼면(change) 재귀 분할 정점까지 모두 다시 만든다 (과제 1의 input / change 차이)
    var twist = document.getElementById( "twist" );
    twist.addEventListener( "input", function () { setTwist( parseFloat( twist.value ), true ); } );
    twist.addEventListener( "change", function () { setTwist( parseFloat( twist.value ), false ); twist.blur(); } );

    document.getElementById( "autoTwist" ).addEventListener( "change", function () {
        toggleAutoTwist();
        this.blur();
    });
    document.getElementById( "levelDown" ).onclick = function () { setLevel( recursionLevel - 1 ); this.blur(); };
    document.getElementById( "levelUp" ).onclick   = function () { setLevel( recursionLevel + 1 ); this.blur(); };
    document.getElementById( "colorBtn" ).onclick  = function () { toggleColor(); this.blur(); };
    document.getElementById( "resetBtn" ).onclick  = function () { resetCanvases(); this.blur(); };
    document.getElementById( "hangBtn" ).onclick   = function () { hangCurrent(); this.blur(); };
    document.getElementById( "mipBtn" ).onclick    = function () { toggleMipmap(); updateRuleUI(); this.blur(); };
    document.getElementById( "benchBtn" ).onclick  = function () { startBenchmark(); this.blur(); };

    window.addEventListener( "keydown", onKeyDown );
    window.addEventListener( "keyup", function ( e ) { keys[ e.code ] = false; } );
    window.addEventListener( "blur", function () { keys = {}; } );

    canvas.addEventListener( "mousedown", function ( e ) {
        drag = { x: e.clientX, y: e.clientY, lastX: e.clientX, lastY: e.clientY, moved: false };
    });
    window.addEventListener( "mousemove", function ( e ) {
        if ( !drag ) return;
        if ( Math.abs( e.clientX - drag.x ) > 4 || Math.abs( e.clientY - drag.y ) > 4 ) drag.moved = true;
        if ( drag.moved && Inspect.on ) {
            // 조각 보기: 좌우로 끌면 조각 둘레를 돌고, 위아래로 끌면 내려다보는 각이 바뀐다
            Inspect.turn = null;
            Inspect.yaw += ( e.clientX - drag.lastX ) * 0.3;
            Inspect.pitch = Math.max( -89.9, Math.min( 0, Inspect.pitch - ( e.clientY - drag.lastY ) * 0.3 ) );
        }
        else if ( drag.moved ) {
            Camera.flight = null;
            Camera.yaw += ( e.clientX - drag.lastX ) * 0.15;
        }
        drag.lastX = e.clientX;
        drag.lastY = e.clientY;
    });
    window.addEventListener( "mouseup", function ( e ) {
        if ( drag && !drag.moved ) clickAt( e );
        drag = null;
    });

    updateRuleUI();
}

function onKeyDown( e )
{
    keys[ e.code ] = true;
    if ( e.code.indexOf( "Arrow" ) === 0 ) e.preventDefault();   // 슬라이더나 페이지가 같이 움직이지 않게
    if ( e.repeat ) return;

    if ( e.code.indexOf( "Digit" ) === 0 ) {
        var n = parseInt( e.code.substr( 5 ) );
        if ( n >= 1 && n <= VIEW_PRESETS.length ) {
            if ( Inspect.on ) exitInspect();
            goToPreset( n - 1 );
            hideInfo();
        }
        return;
    }
    if ( Inspect.on ) {
        // 조각 보기: 방향키는 걷기 대신 조각을 90°씩 돌리거나 위에서 본다
        switch ( e.code ) {
            case "ArrowLeft":  turnInspect( -90 ); return;
            case "ArrowRight": turnInspect( 90 ); return;
            case "ArrowUp":    turnInspect( 0, -89.9 ); return;
            case "ArrowDown":  turnInspect( 0, 0 ); return;
            case "Escape":     exitInspect(); updateHUD(); return;
        }
    }
    switch ( e.code ) {
        case "KeyP": hideInfo(); toggleProjection(); break;
        case "BracketLeft":  setLevel( recursionLevel - 1 ); break;
        case "BracketRight": setLevel( recursionLevel + 1 ); break;
        case "KeyC": toggleColor(); break;
        case "KeyR": resetCanvases(); break;
        case "KeyH": hangCurrent(); break;
        case "KeyM": toggleMipmap(); updateRuleUI(); break;
        case "KeyT": toggleAutoTwist(); break;
        case "KeyU": document.body.classList.toggle( "hide-ui" ); break;
        case "KeyB": startBenchmark(); break;
        case "Escape": hideInfo(); break;
    }
}

// 04강 윈도우 좌표 -> 캔버스 픽셀: y축은 위아래가 반대다
function clickAt( e )
{
    if ( Inspect.on ) return;                   // 조각 보기에서는 끌기만 쓴다
    var rect = canvas.getBoundingClientRect();
    var x = Math.floor( ( e.clientX - rect.left ) * canvas.width / rect.width );
    var y = Math.floor( canvas.height - ( e.clientY - rect.top ) * canvas.height / rect.height ) - 1;

    var id = pickExhibit( x, y );
    var ex = ( id > 0 && id <= EXHIBITS.length ) ? EXHIBITS[ id - 1 ] : ( id === SCULPTURE.id ? SCULPTURE : null );
    if ( ex ) {
        flyTo( ex.pose.x, ex.pose.z, ex.pose.yaw );
        selected = ex;
        showInfo( ex );
    }
    else hideInfo();
}


// ---------------------------------------------------------------------------
//  표시
// ---------------------------------------------------------------------------

function fmt( n ) { return Math.round( n ).toLocaleString( "en-US" ); }
function pct( x ) { return ( 100 * x ).toFixed( 1 ) + "%"; }
function setText( id, text ) { document.getElementById( id ).textContent = text; }

function updateRuleUI()
{
    var gridButtons = document.querySelectorAll( "#ruleGrid button" );
    for ( var i = 0; i < gridButtons.length; ++i ) {
        var cell = parseInt( gridButtons[i].getAttribute( "data-cell" ) );
        var on = Rule.cells.indexOf( cell ) >= 0;
        gridButtons[i].className = on ? "on" : "";
        // 칸별 색을 켜면 버튼에도 같은 색을 칠해 어느 칸이 어떤 색인지 보이게 한다
        var c = PALETTE[ cell ];
        gridButtons[i].style.background = ( on && colorCells )
            ? "rgb(" + Math.round( 255 * c[0] ) + "," + Math.round( 255 * c[1] ) + "," + Math.round( 255 * c[2] ) + ")" : "";
    }
    document.getElementById( "twist" ).value = Math.round( Rule.twist ) % 181;
    setText( "twistText", Math.round( Rule.twist ) );
    document.getElementById( "autoTwist" ).checked = autoTwist;
    setText( "levelText", recursionLevel );
    document.getElementById( "colorBtn" ).className = colorCells ? "on" : "";
    setText( "mipBtn", useMipmap ? "밉맵 켬 (M)" : "밉맵 끔 (M)" );
    updateHUD();
}

function updateHUD()
{
    var m = Rule.cells.length, gen = carpetCanvas.gen;
    setText( "hudRule", ruleName() + " · " + m + "칸 · 비틀기 " + Math.round( Rule.twist ) + "°" );
    setText( "hudDim", "log " + m + " / log 3 = " + ruleDimension( m ).toFixed( 3 ) );
    setText( "hudRec", recursionLevel + "단계 · 정점 " + fmt( 6 * Math.pow( m, recursionLevel ) ) + "개 · " +
                       ( recursiveStale ? "손을 떼면 다시 만듦" : "생성 " + rebuildMs.toFixed( 1 ) + " ms" ) );
    setText( "hudHier", Math.min( recursionLevel, HIER_MAX_LEVEL ) + "단계 · 그리기 " + fmt( hierDraws ) + "회 · 순회 " +
                        traverseMs.toFixed( 1 ) + " ms" );
    setText( "hudChaos", fmt( gen.total ) + " / " + fmt( MAX_POINTS ) + "점" );
    var cov = gen.coverage();
    setText( "hudCover", "4단계 " + pct( cov[0] ) + " · 5단계 " + pct( cov[1] ) );
    var si = sculptInfo;
    var view = !Inspect.on ? "" : ( Inspect.ortho ? " · 정사영" : " · 원근 " + Inspect.fov.toFixed( 1 ) + "°" );
    setText( "hudSculpt", si.m === 0 ? "세 방향을 모두 만족하는 칸이 없음"
                          : si.level + "단계 · 정육면체 " + fmt( si.cubes ) + "개 · 차원 " + ruleDimension( si.m ).toFixed( 3 ) + view );
    setText( "hudFps", Math.round( fps ) + " FPS · 프레임 " + frameMs.toFixed( 1 ) + " ms" );
    if ( bench ) {
        setText( "benchText", "성능 측정 중 " + ( bench.phase + 1 ) + "/3: " + BENCH_PHASES[ bench.phase ] +
                              " · " + fmt( gen.total ) + "점" );
    }
    updateMeasureTable();
    if ( selected ) showInfo( selected );
}

function updateMeasureTable()
{
    var gen = carpetCanvas.gen;
    var html = "<tr><th>점 수</th><th>4단계</th><th>5단계</th><th>측정 차원</th></tr>";
    for ( var i = 0; i < MILESTONES.length; ++i ) {
        var r = null;
        for ( var j = 0; j < gen.records.length; ++j ) if ( gen.records[j].points === MILESTONES[i] ) r = gen.records[j];
        html += "<tr><td>" + fmt( MILESTONES[i] ) + "</td>" +
                "<td>" + ( r ? pct( r.cover[0] ) : "-" ) + "</td>" +
                "<td>" + ( r ? pct( r.cover[1] ) : "-" ) + "</td>" +
                "<td>" + ( r && r.dim !== null ? r.dim.toFixed( 3 ) : "-" ) + "</td></tr>";
    }
    document.getElementById( "measureTable" ).innerHTML = html;

    // 100%에 도달한 점 수와 쿠폰 수집가 기댓값 N·H_N 비교
    var lines = [];
    for ( i = 0; i < COVER_LEVELS.length; ++i ) {
        var N = gen.size[i], got = gen.reached[i];
        lines.push( COVER_LEVELS[i] + "단계(" + fmt( N ) + "칸) 95/99/100% 도달: " +
                    got.map( function ( v ) { return v ? fmt( v ) : "-"; } ).join( " / " ) +
                    "점 · 기댓값 " + fmt( expectedCover( N ) ) + "점" );
    }
    document.getElementById( "couponText" ).innerHTML = lines.join( "<br>" );
}

// 같은 N에 대해 매번 다시 더하지 않도록 기억해 둔다
var couponCache = {};
function expectedCover( N )
{
    if ( !couponCache[N] ) couponCache[N] = couponExpectation( N );
    return couponCache[N];
}

function showInfo( ex )
{
    var m = Rule.cells.length, gen = carpetCanvas.gen, title = "", body = [];
    switch ( ex.kind ) {
        case "recursive":
            title = "재귀 분할";
            body = [ "과제 1의 divideSquare를 네 꼭짓점과 규칙을 받도록 넓혔다. 정점을 미리 만들어 버퍼에 올린다.",
                     recursionLevel + "단계 · 정점 6·" + m + "^" + recursionLevel + " = " + fmt( 6 * Math.pow( m, recursionLevel ) ) + "개",
                     "규칙이 바뀌면 정점을 다시 만든다: " + rebuildMs.toFixed( 1 ) + " ms" ];
            break;
        case "hierarchy":
            title = "계층 모델";
            body = [ "단위 정사각형 하나를 행렬 스택으로 " + fmt( hierDraws ) + "번 그린다. 칸마다 T(c_k)·R(θ)·S(1/3)·T(-c).",
                     Math.min( recursionLevel, HIER_MAX_LEVEL ) + "단계 · 매 프레임 순회 " + traverseMs.toFixed( 1 ) + " ms",
                     "비틀기 각을 바꾸면 다음 프레임에 바로 반영된다." ];
            break;
        case "chaos":
            title = "무작위 점 찍기";
            var cov = gen.coverage();
            body = [ "점 하나에 무작위로 고른 칸의 변환을 계속 적용해 512×512 캔버스 텍스처에 쌓는다.",
                     fmt( gen.total ) + "점 · 4단계 커버리지 " + pct( cov[0] ) + " · 5단계 " + pct( cov[1] ),
                     "40만 점에서 멈춘다. 텍스처에 남으므로 매 프레임 새 점 2,000개만 그린다." ];
            break;
        case "snapshot":
            var meta = snapshots[ ex.slot ].meta;
            title = "지난 작품 " + ( ex.slot + 1 );
            body = meta ? [ meta.name + " · " + meta.m + "칸 · 비틀기 " + meta.twist + "°",
                            fmt( meta.points ) + "점 · 5단계 커버리지 " + pct( meta.cover[1] ),
                            "이론 차원 " + ruleDimension( meta.m ).toFixed( 3 ) + " · 측정 차원 " + meta.dim.toFixed( 3 ) ]
                        : [ "아직 비어 있다. 규칙을 바꾸면(또는 H) 지금 그림이 이 자리에 걸린다." ];
            break;
        case "gasketRec":
            title = "교재 원본: 재귀 분할 Gasket";
            body = [ "gasket2.js의 divideTriangle, " + GASKET_LEVEL + "단계 · 삼각형 " + fmt( Math.pow( 3, GASKET_LEVEL ) ) + "개",
                     "03강 p.54는 --count 뒤 count-1을 넘기지만 원본처럼 count를 넘겼다." ];
            break;
        case "sculpture":
            var si = sculptInfo;
            title = "3D 조각: 같은 규칙의 3차원판";
            body = [ "작은 정육면체 (i, j, k)는 앞·옆·위에서 본 칸이 모두 남긴 칸일 때 남긴다. Carpet이면 Menger 스펀지가 된다.",
                     "3×3×3 = 27칸 중 " + si.m + "칸을 남김 · " + si.level + "단계 정육면체 " + fmt( si.cubes ) + "개 · 보이는 면 " + fmt( si.faces ) +
                     "개 · 차원 log " + si.m + " / log 3 = " + ( si.m ? ruleDimension( si.m ).toFixed( 3 ) : "-" ),
                     si.matches ? "P 키: 원근을 정사영으로 바꾸면 앞면이 2D 그림과 같아진다."
                                : "이 규칙은 세 방향 조건 때문에 앞에서 본 모양이 2D 규칙과 다르다." ];
            break;
        case "gasketChaos":
            title = "교재 원본: 무작위 점 Gasket";
            body = [ "gasket1.js의 방식: 세 꼭짓점 중 하나를 골라 중점으로 이동",
                     fmt( gasketCanvas.gen.total ) + " / " + fmt( GASKET_POINTS ) + "점" ];
            break;
    }
    setText( "infoTitle", title );
    document.getElementById( "infoBody" ).innerHTML = body.join( "<br>" );
    document.getElementById( "info" ).className = "panel";
}

function hideInfo()
{
    selected = null;
    document.getElementById( "info" ).className = "panel hidden";
}
