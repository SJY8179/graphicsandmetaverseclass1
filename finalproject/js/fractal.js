"use strict";

// ---------------------------------------------------------------------------
//  fractal.js : 프랙탈 규칙과 계산
//
//  WebGL을 쓰지 않는 계산만 모은 파일이다. MV.js의 행렬 함수만 사용하므로
//  화면 없이도 이 파일만으로 정점 수, 커버리지, 차원을 반복해서 측정할 수 있다.
//
//  규칙 = 3x3 격자에서 남길 칸 목록 + 비틀기 각
//  남긴 칸 k마다 단위 정사각형을 그 칸으로 옮기는 변환이 하나씩 있다.
//
//      f_k(p) = c_k + R(θ) · (p - c) / 3
//          c   : 단위 정사각형의 중심 (0.5, 0.5)
//          c_k : 칸 k의 중심
//          θ   : 비틀기 각 (0이면 과제 1의 Carpet과 같다)
//
//  세 전시물은 이 변환을 쓰는 방법만 다르다.
//      재귀 분할 : 사각형 꼭짓점에 적용해 정점을 미리 만든다      (과제 1)
//      계층 모델 : 4x4 행렬로 만들어 행렬 스택에 곱해 가며 그린다  (12강)
//      무작위 점 : 점 하나에 무작위로 고른 f_k를 계속 적용한다     (교재 gasket1.js)
// ---------------------------------------------------------------------------

var GRID = 3;            // 3x3 격자
var BURN_IN = 20;        // 처음 20점은 구멍에 찍힐 수 있어 버린다 (5번이면 오차 0.63픽셀 이하)
var FIT_SIZE = 0.88;     // 그림이 캔버스에서 차지하는 비율. 나머지는 여백

// 칸 번호 = row * 3 + col (row 0이 아래)
//      6 7 8
//      3 4 5
//      0 1 2
var RULE_PRESETS = {
    carpet:   { name: "Sierpinski Carpet", cells: [ 0, 1, 2, 3, 5, 6, 7, 8 ] },
    vicsekX:  { name: "Vicsek (X)",        cells: [ 0, 2, 4, 6, 8 ] },
    vicsekP:  { name: "Vicsek (+)",        cells: [ 1, 3, 4, 5, 7 ] },
    triangle: { name: "아래 삼각형",        cells: [ 0, 1, 2, 3, 4, 6 ] },
    diagonal: { name: "대각선",            cells: [ 0, 4, 8 ] },
    full:     { name: "9칸 전체",          cells: [ 0, 1, 2, 3, 4, 5, 6, 7, 8 ] }
};

var Rule = {
    cells: [],    // 남긴 칸 번호 (오름차순)
    twist: 0,     // 비틀기 각(도): 작은 칸을 각자의 중심에서 돌리는 각
    maps: [],     // 칸마다 2D 계수 [a, b, c, d, e, f]:  x' = a x + b y + e,  y' = c x + d y + f
    mats: [],     // 같은 변환의 mat4 (계층 모델용)
    fit: null     // 그림 전체를 캔버스 안에 맞추는 축척과 중심
};

function cellCol( cell ) { return cell % GRID; }
function cellRow( cell ) { return Math.floor( cell / GRID ); }

function setRule( cells, twist )
{
    Rule.cells = cells.slice().sort( function ( a, b ) { return a - b; } );
    Rule.twist = twist;
    Rule.maps = [];
    Rule.mats = [];

    var s = 1 / GRID;
    var t = radians( twist );
    var cs = Math.cos( t ), sn = Math.sin( t );

    for ( var i = 0; i < Rule.cells.length; ++i ) {
        var cx = ( cellCol( Rule.cells[i] ) + 0.5 ) / GRID;
        var cy = ( cellRow( Rule.cells[i] ) + 0.5 ) / GRID;

        // 회전과 1/3 축소를 합친 2x2 부분 + 중심을 칸 중심으로 보내는 이동
        var a = s * cs, b = -s * sn, c = s * sn, d = s * cs;
        Rule.maps.push( [ a, b, c, d, cx - 0.5 * ( a + b ), cy - 0.5 * ( c + d ) ] );

        // 같은 변환을 05강의 고정점 변환 T(p)·R·T(-p) 형태로 쓴다.
        // 다만 마지막 이동이 원래 중심이 아니라 칸의 중심(c_k)으로 간다.
        Rule.mats.push( mult( translate( cx, cy, 0 ),
                        mult( rotateZ( twist ),
                        mult( scalem( s, s, 1 ), translate( -0.5, -0.5, 0 ) ) ) ) );
    }

    Rule.fit = computeFit( Rule.maps );
}

function ruleName()
{
    for ( var key in RULE_PRESETS ) {
        if ( RULE_PRESETS[key].cells.join() === Rule.cells.join() ) return RULE_PRESETS[key].name;
    }
    return "직접 고른 규칙";
}

// 이론 차원 log m / log 3 (작은 칸끼리 겹치지 않을 때의 값)
function ruleDimension( m )
{
    return Math.log( m ) / Math.log( GRID );
}

// 그림 전체를 담는 상자를 구한다.
// 상자 B를 모든 f_k로 옮긴 뒤 다시 감싸는 상자로 바꾸는 일을 반복하면 한 상자로 수렴하고,
// 그 상자는 프랙탈 전체를 담는다. 비틀기가 0이면 단위 정사각형 그대로 나온다.
function computeFit( maps )
{
    if ( maps.length === 0 ) return { scale: FIT_SIZE, cx: 0.5, cy: 0.5 };

    var box = [ 0, 0, 1, 1 ];   // xmin, ymin, xmax, ymax
    for ( var it = 0; it < 60; ++it ) {
        var nb = [ Infinity, Infinity, -Infinity, -Infinity ];
        for ( var i = 0; i < maps.length; ++i ) {
            var f = maps[i];
            for ( var u = 0; u < 2; ++u ) {
                for ( var v = 0; v < 2; ++v ) {
                    var x0 = box[ 2 * u ], y0 = box[ 2 * v + 1 ];
                    var x = f[0] * x0 + f[1] * y0 + f[4];
                    var y = f[2] * x0 + f[3] * y0 + f[5];
                    nb[0] = Math.min( nb[0], x );  nb[1] = Math.min( nb[1], y );
                    nb[2] = Math.max( nb[2], x );  nb[3] = Math.max( nb[3], y );
                }
            }
        }
        box = nb;
    }

    var size = Math.max( box[2] - box[0], box[3] - box[1], 0.05 );   // 칸이 하나면 점 하나로 줄어든다
    return { scale: FIT_SIZE / size, cx: 0.5 * ( box[0] + box[2] ), cy: 0.5 * ( box[1] + box[3] ) };
}

// 프랙탈 좌표 -> 캔버스 좌표([0,1] x [0,1]) 행렬
function fitMatrix( fit )
{
    return mult( translate( 0.5, 0.5, 0 ),
           mult( scalem( fit.scale, fit.scale, 1 ), translate( -fit.cx, -fit.cy, 0 ) ) );
}


// ---------------------------------------------------------------------------
//  재귀 분할 (과제 1의 divideSquare를 넓힌 것)
//
//  과제 1은 사각형을 두 꼭짓점 a, c로 나타냈다. 비틀기가 들어가면 작은 칸이 돌아간
//  사각형이 되므로 네 꼭짓점(왼아래, 오른아래, 오른위, 왼위)을 모두 들고 다닌다.
//  정점 수는 6·mⁿ (m = 남긴 칸 수, n = 단계)으로 미리 알 수 있으므로 vec2 배열을 만든 뒤
//  flatten하지 않고 Float32Array에 바로 채운다. 6단계 Carpet은 정점이 157만 개다.
// ---------------------------------------------------------------------------

function buildSubdivision( level )
{
    var m = Rule.cells.length;
    var count = 6 * Math.pow( m, level );
    var positions = new Float32Array( 2 * count );
    var cells = new Float32Array( count );   // 가장 큰 칸(1단계) 번호. 칸별 색에 쓴다
    var n = 0;

    var t = radians( Rule.twist );
    var cs = Math.cos( t ), sn = Math.sin( t );

    function vertex( x, y, cell )
    {
        positions[ 2 * n ] = x;
        positions[ 2 * n + 1 ] = y;
        cells[n] = cell;
        ++n;
    }

    // q = [ax, ay, bx, by, cx, cy, dx, dy]  (a 왼아래, b 오른아래, c 오른위, d 왼위)
    // 정사각형 하나 = 삼각형 두 개 (a b c), (a c d)
    function square( q, cell )
    {
        vertex( q[0], q[1], cell );  vertex( q[2], q[3], cell );  vertex( q[4], q[5], cell );
        vertex( q[0], q[1], cell );  vertex( q[4], q[5], cell );  vertex( q[6], q[7], cell );
    }

    // 사각형 q 안의 (u, v) 위치 (0 ~ 1). q가 평행사변형이라 쌍선형 보간이 정확하다
    function at( q, u, v )
    {
        var x0 = q[0] + ( q[2] - q[0] ) * u, y0 = q[1] + ( q[3] - q[1] ) * u;   // 아래 변 위의 점
        var x1 = q[6] + ( q[4] - q[6] ) * u, y1 = q[7] + ( q[5] - q[7] ) * u;   // 위 변 위의 점
        return [ x0 + ( x1 - x0 ) * v, y0 + ( y1 - y0 ) * v ];
    }

    function divide( q, count, top )
    {
        if ( count === 0 ) {
            square( q, top );
            return;
        }

        for ( var i = 0; i < m; ++i ) {
            var cell = Rule.cells[i];
            var u0 = cellCol( cell ) / GRID, u1 = ( cellCol( cell ) + 1 ) / GRID;
            var v0 = cellRow( cell ) / GRID, v1 = ( cellRow( cell ) + 1 ) / GRID;

            var a = at( q, u0, v0 ), b = at( q, u1, v0 ), c = at( q, u1, v1 ), d = at( q, u0, v1 );
            var sub = [ a[0], a[1], b[0], b[1], c[0], c[1], d[0], d[1] ];
            if ( Rule.twist !== 0 ) rotateAboutCenter( sub, cs, sn );

            divide( sub, count - 1, ( top < 0 ) ? cell : top );
        }
    }

    divide( [ 0, 0, 1, 0, 1, 1, 0, 1 ], level, -1 );
    return { positions: positions, cells: cells, count: count };
}

// 사각형 q를 자기 중심에서 돌린다.
// 2차원 회전은 순서를 바꿔도 결과가 같아서, 이렇게 매 단계 돌리면 f_k를 합성한 것과 같아진다
function rotateAboutCenter( q, cs, sn )
{
    var mx = ( q[0] + q[2] + q[4] + q[6] ) / 4;
    var my = ( q[1] + q[3] + q[5] + q[7] ) / 4;
    for ( var i = 0; i < 8; i += 2 ) {
        var x = q[i] - mx, y = q[i + 1] - my;
        q[i]     = mx + cs * x - sn * y;
        q[i + 1] = my + sn * x + cs * y;
    }
}


// ---------------------------------------------------------------------------
//  교재 원본 Sierpinski Gasket (오른쪽 벽)
//  재귀는 교재 gasket2.js의 divideTriangle 그대로다.
//  (03 p.54는 --count 뒤에 count-1을 넘겨 두 번 줄어드는데, 원본처럼 count를 넘긴다)
// ---------------------------------------------------------------------------

var GASKET = [ vec2( 0.0, 0.0 ), vec2( 1.0, 0.0 ), vec2( 0.5, Math.sqrt( 3 ) / 2 ) ];
var GASKET_FIT = { scale: FIT_SIZE, cx: 0.5, cy: Math.sqrt( 3 ) / 4 };
var GASKET_CELL = [ 0, 2, 7 ];   // 꼭짓점 0, 1, 2의 색을 Carpet 팔레트의 칸 0, 2, 7 색으로 칠한다

function buildGasket( level )
{
    var count = 3 * Math.pow( 3, level );
    var positions = new Float32Array( 2 * count );
    var cells = new Float32Array( count );
    var n = 0;

    function triangle( a, b, c, cell )
    {
        [ a, b, c ].forEach( function ( p ) {
            positions[ 2 * n ] = p[0];  positions[ 2 * n + 1 ] = p[1];  cells[n] = cell;  ++n;
        });
    }

    function divideTriangle( a, b, c, count, top )
    {
        if ( count === 0 ) {
            triangle( a, b, c, top );
            return;
        }
        var ab = mix( a, b, 0.5 );
        var ac = mix( a, c, 0.5 );
        var bc = mix( b, c, 0.5 );
        --count;
        // 꼭짓점 a 쪽, c 쪽, b 쪽 작은 삼각형. 색은 가장 큰 삼각형이 붙은 꼭짓점으로 정한다
        divideTriangle( a, ab, ac, count, ( top < 0 ) ? GASKET_CELL[0] : top );
        divideTriangle( c, ac, bc, count, ( top < 0 ) ? GASKET_CELL[2] : top );
        divideTriangle( b, bc, ab, count, ( top < 0 ) ? GASKET_CELL[1] : top );
    }

    divideTriangle( GASKET[0], GASKET[1], GASKET[2], level, -1 );
    return { positions: positions, cells: cells, count: count };
}


// ---------------------------------------------------------------------------
//  무작위 점 찍기 + 커버리지 계측
//
//  점 p에 f_k를 적용하면 p는 칸 k 안으로 들어간다. 따라서 최근에 고른 칸 번호 n개가
//  그 점이 들어 있는 n단계 칸을 정확히 정한다 (가장 최근에 고른 것이 가장 큰 칸).
//  이 번호들을 m진수 한 자리씩 이어 붙인 값을 칸의 이름으로 쓰면, 좌표를 격자에 넣어
//  계산하지 않아도 되고 비틀기가 있어도 그대로 맞다.
// ---------------------------------------------------------------------------

var COVER_LEVELS = [ 4, 5 ];
var MILESTONES = [ 10000, 50000, 100000, 400000 ];
var COVER_TARGETS = [ 0.95, 0.99, 1.0 ];

function CarpetChaos()
{
    this.reset();
}

CarpetChaos.prototype.reset = function ()
{
    this.m = Rule.cells.length;
    this.x = 0.5;
    this.y = 0.5;               // 시작점: 가장 큰 구멍의 한가운데 (가장 나쁜 경우)
    this.cell = -1;
    this.total = 0;             // 버린 20점을 뺀, 찍은 점 수

    this.size = [];             // n단계 칸 수 mⁿ
    this.visited = [];          // 칸마다 찍힌 적이 있는지 (Uint8Array 비트맵)
    this.covered = [];          // 찍힌 칸 수
    this.addr = [];             // 지금 점이 들어 있는 n단계 칸 번호
    this.reached = [];          // 95%, 99%, 100%에 처음 도달한 점 수 (아직이면 0)
    for ( var i = 0; i < COVER_LEVELS.length; ++i ) {
        var N = Math.pow( this.m, COVER_LEVELS[i] );
        this.size.push( N );
        this.visited.push( new Uint8Array( N ) );
        this.covered.push( 0 );
        this.addr.push( 0 );
        this.reached.push( [ 0, 0, 0 ] );
    }
    this.records = [];          // 1만 / 5만 / 10만 / 40만 점에서의 커버리지

    for ( var j = 0; j < BURN_IN; ++j ) this.step( false );
};

// 점 하나를 만들고, 고른 칸 번호(0 ~ 8)를 돌려준다
CarpetChaos.prototype.step = function ( record )
{
    var k = Math.floor( Math.random() * this.m );
    var f = Rule.maps[k];
    var x = this.x, y = this.y;
    this.x = f[0] * x + f[1] * y + f[4];
    this.y = f[2] * x + f[3] * y + f[5];
    this.cell = Rule.cells[k];

    for ( var i = 0; i < this.size.length; ++i ) {
        this.addr[i] = ( this.addr[i] * this.m + k ) % this.size[i];   // 가장 오래된 자리는 밀려난다
    }
    if ( !record ) return this.cell;

    this.total++;
    for ( i = 0; i < this.size.length; ++i ) {
        if ( this.visited[i][ this.addr[i] ] ) continue;
        this.visited[i][ this.addr[i] ] = 1;
        this.covered[i]++;
        for ( var t = 0; t < COVER_TARGETS.length; ++t ) {
            if ( !this.reached[i][t] && this.covered[i] >= COVER_TARGETS[t] * this.size[i] ) {
                this.reached[i][t] = this.total;
            }
        }
    }
    if ( MILESTONES.indexOf( this.total ) >= 0 ) {
        this.records.push( { points: this.total, cover: this.coverage(), dim: null } );
    }
    return this.cell;
};

CarpetChaos.prototype.coverage = function ()
{
    var c = [];
    for ( var i = 0; i < this.size.length; ++i ) c.push( this.covered[i] / this.size[i] );
    return c;
};

// 쿠폰 수집가 문제: N종류를 모두 모으는 데 필요한 횟수의 기댓값 N·H_N
function couponExpectation( N )
{
    var h = 0;
    for ( var i = 1; i <= N; ++i ) h += 1 / i;
    return N * h;
}

// 교재 gasket1.js와 같은 방식: 세 꼭짓점 중 하나를 골라 중점으로 이동
function GasketChaos()
{
    this.reset();
}

GasketChaos.prototype.reset = function ()
{
    var u = add( GASKET[0], GASKET[1] );
    var v = add( GASKET[0], GASKET[2] );
    var p = scale( 0.25, add( u, v ) );     // 교재와 같은 시작점 (삼각형 안쪽)
    this.x = p[0];
    this.y = p[1];
    this.total = 0;
    for ( var j = 0; j < BURN_IN; ++j ) this.step( false );
};

GasketChaos.prototype.step = function ( record )
{
    var j = Math.floor( Math.random() * 3 );
    this.x = 0.5 * ( this.x + GASKET[j][0] );
    this.y = 0.5 * ( this.y + GASKET[j][1] );
    if ( record ) this.total++;
    return GASKET_CELL[j];
};


// ---------------------------------------------------------------------------
//  상자 세기 차원
//  캔버스 픽셀에서 잉크가 있는 곳(ink[i] = 1)을 받아, 상자 크기 s를 2 ~ 64 픽셀로 바꾸며
//  잉크가 하나라도 있는 상자 수 N(s)를 센다. log N(s)를 log(1/s)에 대해 최소제곱으로
//  직선 맞춤한 기울기가 측정 차원이다.
// ---------------------------------------------------------------------------

function boxDimension( ink, size )
{
    var xs = [], ys = [], counts = [];
    for ( var s = 2; s <= 64; s *= 2 ) {
        var nb = size / s, cnt = 0;
        for ( var by = 0; by < nb; ++by ) {
            for ( var bx = 0; bx < nb; ++bx ) {
                var found = false;
                for ( var y = by * s; y < ( by + 1 ) * s && !found; ++y ) {
                    var row = y * size;
                    for ( var x = bx * s; x < ( bx + 1 ) * s; ++x ) {
                        if ( ink[ row + x ] ) { found = true; break; }
                    }
                }
                if ( found ) cnt++;
            }
        }
        counts.push( cnt );
        xs.push( Math.log( 1 / s ) );
        ys.push( Math.log( Math.max( cnt, 1 ) ) );
    }

    var n = xs.length, mx = 0, my = 0;
    for ( var i = 0; i < n; ++i ) { mx += xs[i] / n; my += ys[i] / n; }
    var sxy = 0, sxx = 0;
    for ( i = 0; i < n; ++i ) {
        sxy += ( xs[i] - mx ) * ( ys[i] - my );
        sxx += ( xs[i] - mx ) * ( xs[i] - mx );
    }
    return { dim: sxy / sxx, counts: counts };
}


// ---------------------------------------------------------------------------
//  3D 조각: 같은 3x3 규칙으로 만든 3x3x3 규칙
//
//  작은 정육면체 (i, j, k)는 앞(i, j), 옆(k, j), 위(i, k) 세 방향으로 비춘 칸이 모두
//  남긴 칸일 때만 남긴다. Carpet이면 좌표 두 개 이상이 가운데(1)인 7칸이 빠져 20칸이
//  남는 Menger 스펀지가 된다. 단계마다 자릿수가 따로 정해지므로, 첫 단계에서 앞면 투영이
//  2D 규칙과 같으면 몇 단계를 내려가도 앞에서 평행하게 본 모양은 2D 그림과 같다.
//
//  WebGL을 쓰지 않는다. 정점 배열만 만들고, 버퍼에 올리는 일은 main.js가 한다.
// ---------------------------------------------------------------------------

var SCULPT_MAX_LEVEL = 3;       // Carpet 3단계 = 정육면체 8,000개, 보이는 면 18,048개

function ruleHas( cells, x, y ) { return cells.indexOf( y * GRID + x ) >= 0; }

function sculptureCells( cells )
{
    var list = [];
    for ( var k = 0; k < GRID; ++k )
        for ( var j = 0; j < GRID; ++j )
            for ( var i = 0; i < GRID; ++i )
                if ( ruleHas( cells, i, j ) && ruleHas( cells, k, j ) && ruleHas( cells, i, k ) )
                    list.push( [ i, j, k ] );
    return list;
}

// 앞에서 본 칸(i, j) 모음이 2D 규칙과 같은지. 같으면 정사영 앞면이 2D 그림과 같다
function sculptureMatchesRule( list, cells )
{
    var seen = {};
    list.forEach( function ( c ) { seen[ c[1] * GRID + c[0] ] = true; } );
    return Object.keys( seen ).length === cells.length &&
           cells.every( function ( c ) { return seen[c]; } );
}

// 면마다 바깥 법선 n과, u x v = n이 되는 두 변 u, v (바깥에서 보면 반시계 방향)
var CUBE_FACES = [
    { n: [  1, 0, 0 ], o: [ 1, 0, 0 ], u: [ 0, 1, 0 ], v: [ 0, 0, 1 ] },
    { n: [ -1, 0, 0 ], o: [ 0, 0, 0 ], u: [ 0, 0, 1 ], v: [ 0, 1, 0 ] },
    { n: [ 0,  1, 0 ], o: [ 0, 1, 0 ], u: [ 0, 0, 1 ], v: [ 1, 0, 0 ] },
    { n: [ 0, -1, 0 ], o: [ 0, 0, 0 ], u: [ 1, 0, 0 ], v: [ 0, 0, 1 ] },
    { n: [ 0, 0,  1 ], o: [ 0, 0, 1 ], u: [ 1, 0, 0 ], v: [ 0, 1, 0 ] },
    { n: [ 0, 0, -1 ], o: [ 0, 0, 0 ], u: [ 0, 1, 0 ], v: [ 1, 0, 0 ] }
];

// level 단계 조각을 단위 정육면체 [0,1]^3 안에 만든다.
// 칸을 3배씩 나눠 내려간 뒤 격자에 표시하고, 이웃 칸이 비어 있는 면만 삼각형 두 개로 만든다
// (붙어 있는 면은 보이지 않으므로 그리지 않는다).
function buildSculpture( level )
{
    var C = sculptureCells( Rule.cells );
    var n = Math.max( 1, Math.min( SCULPT_MAX_LEVEL, level ) );
    var G = Math.pow( GRID, n );
    var grid = new Uint8Array( G * G * G );      // 0 = 빈 칸, 1 + (첫 단계 앞면 칸 번호)

    var cubes = [ [ 0, 0, 0, 0 ] ];
    for ( var d = 0; d < n; ++d ) {
        var next = [];
        for ( var a = 0; a < cubes.length; ++a ) {
            var p = cubes[a];
            for ( var b = 0; b < C.length; ++b ) {
                var c = C[b];
                // 칸별 색은 첫 단계에서 앞에서 본 칸 번호로 정한다 (2D 그림의 칸별 색과 같은 자리)
                next.push( [ 3 * p[0] + c[0], 3 * p[1] + c[1], 3 * p[2] + c[2], ( d === 0 ) ? c[1] * GRID + c[0] : p[3] ] );
            }
        }
        cubes = next;
    }
    if ( C.length === 0 ) cubes = [];
    for ( a = 0; a < cubes.length; ++a ) {
        var q = cubes[a];
        grid[ ( q[2] * G + q[1] ) * G + q[0] ] = 1 + q[3];
    }

    function filled( x, y, z ) {
        if ( x < 0 || y < 0 || z < 0 || x >= G || y >= G || z >= G ) return false;
        return grid[ ( z * G + y ) * G + x ] > 0;
    }

    // 먼저 보이는 면의 수를 세어 배열 크기를 정한 뒤 채운다
    var faces = 0, f, q2;
    for ( a = 0; a < cubes.length; ++a ) {
        q2 = cubes[a];
        for ( f = 0; f < 6; ++f ) {
            var nn = CUBE_FACES[f].n;
            if ( !filled( q2[0] + nn[0], q2[1] + nn[1], q2[2] + nn[2] ) ) faces++;
        }
    }

    var positions = new Float32Array( 18 * faces );
    var normals = new Float32Array( 18 * faces );
    var cellIds = new Float32Array( 6 * faces );
    var v = 0, s = 1 / G;
    for ( a = 0; a < cubes.length; ++a ) {
        q2 = cubes[a];
        for ( f = 0; f < 6; ++f ) {
            var F = CUBE_FACES[f];
            if ( filled( q2[0] + F.n[0], q2[1] + F.n[1], q2[2] + F.n[2] ) ) continue;
            var corner = [];
            for ( var t = 0; t < 4; ++t ) {
                var du = ( t === 1 || t === 2 ) ? 1 : 0, dv = ( t >= 2 ) ? 1 : 0;
                corner.push( [ ( q2[0] + F.o[0] + du * F.u[0] + dv * F.v[0] ) * s,
                               ( q2[1] + F.o[1] + du * F.u[1] + dv * F.v[1] ) * s,
                               ( q2[2] + F.o[2] + du * F.u[2] + dv * F.v[2] ) * s ] );
            }
            [ 0, 1, 2, 0, 2, 3 ].forEach( function ( idx ) {
                positions.set( corner[idx], 3 * v );
                normals.set( F.n, 3 * v );
                cellIds[v] = q2[3];
                v++;
            });
        }
    }

    return {
        positions: positions, normals: normals, cells: cellIds, count: v,
        level: n, m: C.length, cubes: cubes.length, faces: faces,
        matches: C.length > 0 && sculptureMatchesRule( C, Rule.cells )
    };
}
