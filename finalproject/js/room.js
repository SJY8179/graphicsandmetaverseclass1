"use strict";

// ---------------------------------------------------------------------------
//  room.js : 전시실 기하
//  - 방: 바닥과 벽 네 면 (천장 없음). 법선은 모두 방 안쪽을 향한다.
//  - 액자: 06강 colorCube와 같은 순서로 만든 단위 정육면체를 얇게 늘려 쓴다.
//  - 그림: 단위 정사각형 [0,1] x [0,1] 하나를 각 벽 위치로 옮겨 쓴다.
//  정점 하나 = 위치(vec4), 법선(vec3), 텍스처 좌표(vec2)
// ---------------------------------------------------------------------------

var ROOM = { xmin: -6.0, xmax: 6.0, zmin: -5.0, zmax: 5.0, height: 3.6 };
var FLOOR_TILE = 4.0;     // 바닥 텍스처 한 장이 덮는 길이(m). 좌표가 1을 넘으면 REPEAT로 반복된다

function Mesh()
{
    this.positions = [];
    this.normals = [];
    this.texcoords = [];
}

// 사각형 하나 = 삼각형 두 개 (a b c), (a c d). 06강 quad()와 같은 순서
Mesh.prototype.quad = function ( a, b, c, d, n, ta, tb, tc, td )
{
    this.positions.push( a, b, c, a, c, d );
    for ( var i = 0; i < 6; ++i ) this.normals.push( n );
    this.texcoords.push( ta, tb, tc, ta, tc, td );
};

function buildRoom()
{
    var m = new Mesh();
    var x0 = ROOM.xmin, x1 = ROOM.xmax, z0 = ROOM.zmin, z1 = ROOM.zmax, h = ROOM.height;
    var T = FLOOR_TILE;

    // 바닥 (법선 +y). 텍스처 좌표 = 위치 / 4 m 이므로 바닥 전체에서 3 x 2.5번 반복된다
    m.quad( vec4( x0, 0, z1, 1 ), vec4( x1, 0, z1, 1 ), vec4( x1, 0, z0, 1 ), vec4( x0, 0, z0, 1 ),
            vec3( 0, 1, 0 ),
            vec2( x0 / T, z1 / T ), vec2( x1 / T, z1 / T ), vec2( x1 / T, z0 / T ), vec2( x0 / T, z0 / T ) );

    var t0 = vec2( 0, 0 );   // 벽은 텍스처를 쓰지 않는다
    // 뒷벽 z = -5 (법선 +z)
    m.quad( vec4( x0, 0, z0, 1 ), vec4( x1, 0, z0, 1 ), vec4( x1, h, z0, 1 ), vec4( x0, h, z0, 1 ),
            vec3( 0, 0, 1 ), t0, t0, t0, t0 );
    // 앞벽 z = +5 (법선 -z)
    m.quad( vec4( x1, 0, z1, 1 ), vec4( x0, 0, z1, 1 ), vec4( x0, h, z1, 1 ), vec4( x1, h, z1, 1 ),
            vec3( 0, 0, -1 ), t0, t0, t0, t0 );
    // 왼쪽 벽 x = -6 (법선 +x)
    m.quad( vec4( x0, 0, z1, 1 ), vec4( x0, 0, z0, 1 ), vec4( x0, h, z0, 1 ), vec4( x0, h, z1, 1 ),
            vec3( 1, 0, 0 ), t0, t0, t0, t0 );
    // 오른쪽 벽 x = +6 (법선 -x)
    m.quad( vec4( x1, 0, z0, 1 ), vec4( x1, 0, z1, 1 ), vec4( x1, h, z1, 1 ), vec4( x1, h, z0, 1 ),
            vec3( -1, 0, 0 ), t0, t0, t0, t0 );
    return m;
}

// 06강 colorCube: 정점 8개로 면 6개를 만든다. 면마다 바깥을 향하는 법선을 붙였다
function buildBox()
{
    var v = [
        vec4( -0.5, -0.5,  0.5, 1 ), vec4( -0.5,  0.5,  0.5, 1 ),
        vec4(  0.5,  0.5,  0.5, 1 ), vec4(  0.5, -0.5,  0.5, 1 ),
        vec4( -0.5, -0.5, -0.5, 1 ), vec4( -0.5,  0.5, -0.5, 1 ),
        vec4(  0.5,  0.5, -0.5, 1 ), vec4(  0.5, -0.5, -0.5, 1 )
    ];
    var faces = [ [ 1, 0, 3, 2 ], [ 2, 3, 7, 6 ], [ 3, 0, 4, 7 ], [ 6, 5, 1, 2 ], [ 4, 5, 6, 7 ], [ 5, 4, 0, 1 ] ];
    var normals = [ vec3( 0, 0, 1 ), vec3( 1, 0, 0 ), vec3( 0, -1, 0 ), vec3( 0, 1, 0 ), vec3( 0, 0, -1 ), vec3( -1, 0, 0 ) ];

    var m = new Mesh();
    var t0 = vec2( 0, 0 );
    for ( var i = 0; i < 6; ++i ) {
        var f = faces[i];
        m.quad( v[ f[0] ], v[ f[1] ], v[ f[2] ], v[ f[3] ], normals[i], t0, t0, t0, t0 );
    }
    return m;
}

// 그림 한 장: 단위 정사각형 (법선 +z). 텍스처 좌표 = 위치
function buildPicture()
{
    var m = new Mesh();
    m.quad( vec4( 0, 0, 0, 1 ), vec4( 1, 0, 0, 1 ), vec4( 1, 1, 0, 1 ), vec4( 0, 1, 0, 1 ),
            vec3( 0, 0, 1 ),
            vec2( 0, 0 ), vec2( 1, 0 ), vec2( 1, 1 ), vec2( 0, 1 ) );
    return m;
}

// 09강 예제와 같은 체커보드 이미지 (texSize x texSize, numChecks x numChecks 칸)
function checkerboardImage( texSize, numChecks, c1, c2 )
{
    var image = new Uint8Array( 4 * texSize * texSize );
    var cell = texSize / numChecks;
    for ( var i = 0; i < texSize; i++ ) {
        for ( var j = 0; j < texSize; j++ ) {
            var c = ( Math.floor( i / cell ) % 2 === Math.floor( j / cell ) % 2 ) ? c1 : c2;
            var k = 4 * ( i * texSize + j );
            image[k] = c[0];  image[k + 1] = c[1];  image[k + 2] = c[2];  image[k + 3] = 255;
        }
    }
    return image;
}
