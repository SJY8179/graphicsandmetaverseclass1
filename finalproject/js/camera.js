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

// 시점 프리셋 (숫자 키 1 ~ 7)
var VIEW_PRESETS = [
    { name: "전시실 전체",        x:  5.0, z:  3.4, lookX: -1.0, lookZ: -2.2 },
    { name: "뒷벽 세 작품",       x:  0.0, z:  2.6, yaw:   0 },
    { name: "재귀 분할 가까이",   x: -3.4, z: -3.6, yaw:   0 },
    { name: "재귀 분할 멀리",     x: -3.4, z:  4.5, yaw:   0 },
    { name: "지난 작품 벽",       x: -1.3, z:  0.0, yaw: -90 },
    { name: "교재 원본 Gasket",   x:  2.2, z:  0.0, yaw:  90 },
    { name: "3D 조각",            x:  0.0, z:  0.6, yaw: 180 }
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

    // 조각 받침대를 뚫고 지나가지 않게, 받침대 중심에서 1 m 안으로는 들어가지 않는다
    var dx = Camera.x - SCULPTURE.x, dz = Camera.z - SCULPTURE.z;
    var d = Math.sqrt( dx * dx + dz * dz );
    if ( d < 1.0 && d > 1e-6 ) {
        Camera.x = SCULPTURE.x + dx / d;
        Camera.z = SCULPTURE.z + dz / d;
    }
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


// ---------------------------------------------------------------------------
//  조각 보기: 3D 조각을 가운데 두고 도는 카메라 (07강 원근 투영과 평행 투영)
//
//  원근에서 정사영으로 바꿀 때는 시야각을 줄이면서 카메라를 뒤로 물린다. 조각 중심을 지나는
//  면이 화면에서 늘 같은 크기(세로 절반 INSPECT_HALF)로 보이도록 거리를
//  dist = INSPECT_HALF / tan(fov / 2)로 둔다 (dolly zoom). 시야각이 0에 가까워지면 투영선이
//  평행해지므로, 마지막에 ortho()로 바꿔도 화면이 거의 그대로 이어진다.
//  정사영에서는 구멍의 옆벽이 시선과 나란해져 보이지 않으므로, 앞면만 남아 2D 그림과 같아진다.
// ---------------------------------------------------------------------------

var INSPECT_FOV = 50;          // 원근일 때 세로 시야각(도)
var ORTHO_FOV = 0.5;           // 이 각까지 줄인 뒤 정사영으로 바꾼다
var INSPECT_HALF = 0.75;       // 조각 중심을 지나는 면에서 화면 세로 절반에 들어가는 길이(m)

var Inspect = { on: false, yaw: 180, pitch: 0, fov: INSPECT_FOV, ortho: false, zoom: null, turn: null };

function enterInspect()
{
    Inspect.on = true;
    Inspect.yaw = 180;             // 전시실 안쪽에서 조각 앞면을 보는 방향
    Inspect.pitch = 0;
    Inspect.fov = INSPECT_FOV;
    Inspect.ortho = false;
    Inspect.zoom = null;
    Inspect.turn = null;
    document.body.classList.add( "inspecting" );
}

function exitInspect()
{
    Inspect.on = false;
    Inspect.zoom = null;
    Inspect.turn = null;
    document.body.classList.remove( "inspecting" );
}

// P 키: 원근 <-> 정사영. 시야각을 로그 눈금으로 보간해 줄어드는 빠르기가 고르게 보이게 한다
function toggleProjection()
{
    if ( !Inspect.on ) enterInspect();
    var goingOrtho = Inspect.zoom ? Inspect.zoom.to === ORTHO_FOV : Inspect.ortho;
    Inspect.ortho = false;
    Inspect.zoom = { from: Inspect.fov, to: goingOrtho ? INSPECT_FOV : ORTHO_FOV, t: 0, duration: 2.0 };
}

// 방향 바꾸기: dyaw만큼 돌고, pitch를 주면 그 높이로 (위에서 보기 -89.9, 앞에서 보기 0)
function turnInspect( dyaw, pitch )
{
    Inspect.turn = {
        yaw0: Inspect.yaw, yaw1: Inspect.yaw + dyaw,
        pitch0: Inspect.pitch, pitch1: ( pitch === undefined ) ? Inspect.pitch : pitch,
        t: 0, duration: 0.8
    };
}

function updateInspect( dt )
{
    if ( !Inspect.on ) return;
    var z = Inspect.zoom;
    if ( z ) {
        z.t += dt;
        var s = Math.min( z.t / z.duration, 1.0 ), e = s * s * ( 3 - 2 * s );
        Inspect.fov = Math.exp( Math.log( z.from ) + ( Math.log( z.to ) - Math.log( z.from ) ) * e );
        if ( s >= 1.0 ) {
            Inspect.fov = z.to;
            Inspect.ortho = ( z.to === ORTHO_FOV );
            Inspect.zoom = null;
        }
    }
    var t = Inspect.turn;
    if ( t ) {
        t.t += dt;
        var s2 = Math.min( t.t / t.duration, 1.0 ), e2 = s2 * s2 * ( 3 - 2 * s2 );
        Inspect.yaw = t.yaw0 + ( t.yaw1 - t.yaw0 ) * e2;
        Inspect.pitch = t.pitch0 + ( t.pitch1 - t.pitch0 ) * e2;
        if ( s2 >= 1.0 ) Inspect.turn = null;
    }
}

// 조각 보기의 뷰 행렬과 투영 행렬. 조각 반지름이 0.8 m보다 작으므로 앞뒤로 1.2 m만 남긴다
function inspectCamera( aspect )
{
    var dist = INSPECT_HALF / Math.tan( radians( Inspect.fov / 2 ) );
    var y = radians( Inspect.yaw ), p = radians( Inspect.pitch );
    var f = [ Math.cos( p ) * Math.sin( y ), Math.sin( p ), -Math.cos( p ) * Math.cos( y ) ];
    var c = SCULPTURE.center;
    var eye = vec3( c[0] - f[0] * dist, c[1] - f[1] * dist, c[2] - f[2] * dist );
    var near = Math.max( 0.05, dist - 1.2 ), far = dist + 1.2;
    var h = INSPECT_HALF;
    return {
        view: lookAt( eye, c, vec3( 0, 1, 0 ) ),
        projection: Inspect.ortho ? ortho( -h * aspect, h * aspect, -h, h, near, far )
                                  : perspective( Inspect.fov, aspect, near, far )
    };
}
