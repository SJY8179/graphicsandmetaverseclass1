"use strict";

// ---------------------------------------------------------------------------
//  camera.js : 1인칭 카메라
//  바꾸는 값은 바닥 위의 위치(x, z)와 바라보는 방향 yaw뿐이다. 눈높이는 1.6 m로 고정.
//  yaw = 0이면 -z(뒷벽) 쪽, 90이면 +x(오른쪽 벽) 쪽을 본다.
//  이동량에 프레임 사이 시간(dt)을 곱해 프레임 수와 관계없이 같은 속도로 움직인다.
// ---------------------------------------------------------------------------

var EYE_HEIGHT = 1.6;
var EYE_PITCH = -2.0;      // 살짝 내려다본다 (도)
var MOVE_SPEED = 2.4;      // m/s
var TURN_SPEED = 80;       // 도/s
var WALL_MARGIN = 0.45;    // 벽에서 이만큼 떨어진 곳까지만 갈 수 있다

var Camera = { x: 0.0, z: 4.2, yaw: 0.0, flight: null };

// 시점 프리셋 (숫자 키 1 ~ 6)
var VIEW_PRESETS = [
    { name: "전시실 전체",        x:  5.0, z:  4.3, lookX: -1.0, lookZ: -2.0 },
    { name: "뒷벽 세 작품",       x:  0.0, z:  2.6, yaw:   0 },
    { name: "재귀 분할 가까이",   x: -3.4, z: -3.6, yaw:   0 },
    { name: "재귀 분할 멀리",     x: -3.4, z:  4.5, yaw:   0 },
    { name: "지난 작품 벽",       x: -1.3, z:  0.0, yaw: -90 },
    { name: "교재 원본 Gasket",   x:  2.2, z:  0.0, yaw:  90 }
];

function forwardOf( yaw )
{
    var t = radians( yaw );
    return [ Math.sin( t ), -Math.cos( t ) ];     // (x, z)
}

// (x, z)에서 (tx, tz)를 바라보는 yaw
function yawToward( x, z, tx, tz )
{
    return Math.atan2( tx - x, -( tz - z ) ) * 180 / Math.PI;
}

function clampToRoom()
{
    Camera.x = Math.max( ROOM.xmin + WALL_MARGIN, Math.min( ROOM.xmax - WALL_MARGIN, Camera.x ) );
    Camera.z = Math.max( ROOM.zmin + WALL_MARGIN, Math.min( ROOM.zmax - WALL_MARGIN, Camera.z ) );
}

function updateCamera( dt, keys )
{
    var turn = 0, move = 0, side = 0;
    if ( keys.ArrowLeft )  turn -= 1;
    if ( keys.ArrowRight ) turn += 1;
    if ( keys.ArrowUp   || keys.KeyW ) move += 1;
    if ( keys.ArrowDown || keys.KeyS ) move -= 1;
    if ( keys.KeyA ) side -= 1;
    if ( keys.KeyD ) side += 1;

    // 시점 이동 중에 키를 누르면 이동을 멈추고 바로 조작을 넘겨준다
    if ( Camera.flight && ( turn || move || side ) ) Camera.flight = null;

    if ( Camera.flight ) {
        var f = Camera.flight;
        f.t += dt;
        var s = Math.min( f.t / f.duration, 1.0 );
        var e = s * s * ( 3 - 2 * s );           // 시작과 끝을 천천히 (smoothstep)
        Camera.x   = f.x0 + ( f.x1 - f.x0 ) * e;
        Camera.z   = f.z0 + ( f.z1 - f.z0 ) * e;
        Camera.yaw = f.yaw0 + ( f.yaw1 - f.yaw0 ) * e;
        if ( s >= 1.0 ) Camera.flight = null;
        return;
    }

    Camera.yaw += turn * TURN_SPEED * dt;
    var fw = forwardOf( Camera.yaw );
    var right = [ -fw[1], fw[0] ];               // 앞 방향을 시계 방향으로 90도 돌린 것
    Camera.x += ( fw[0] * move + right[0] * side ) * MOVE_SPEED * dt;
    Camera.z += ( fw[1] * move + right[1] * side ) * MOVE_SPEED * dt;
    clampToRoom();
}

// 목표 자세까지 duration초 동안 보간한다. yaw는 가까운 쪽으로 돈다
function flyTo( x, z, yaw, duration )
{
    var dyaw = ( ( yaw - Camera.yaw ) % 360 + 540 ) % 360 - 180;
    Camera.flight = {
        x0: Camera.x, z0: Camera.z, yaw0: Camera.yaw,
        x1: x, z1: z, yaw1: Camera.yaw + dyaw,
        t: 0, duration: duration || 1.2
    };
}

function goToPreset( i )
{
    var p = VIEW_PRESETS[i];
    var yaw = ( p.yaw !== undefined ) ? p.yaw : yawToward( p.x, p.z, p.lookX, p.lookZ );
    flyTo( p.x, p.z, yaw );
}

function cameraViewMatrix()
{
    var fw = forwardOf( Camera.yaw );
    var p = radians( EYE_PITCH );
    var eye = vec3( Camera.x, EYE_HEIGHT, Camera.z );
    var at  = vec3( Camera.x + fw[0] * Math.cos( p ), EYE_HEIGHT + Math.sin( p ), Camera.z + fw[1] * Math.cos( p ) );
    return lookAt( eye, at, vec3( 0, 1, 0 ) );
}
