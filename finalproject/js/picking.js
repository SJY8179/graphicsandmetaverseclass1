"use strict";

// ---------------------------------------------------------------------------
//  picking.js : 색상으로 선택하기 (11강 p.45 ~ 54)
//
//  클릭하면 작품마다 고유한 색(R = 작품 번호 / 255)으로, 조명 없이 오프스크린 버퍼에
//  장면을 한 번 그린다. 그리고 gl.readPixels로 마우스 위치의 색을 읽어 작품을 알아낸다.
//  벽과 액자는 번호 0(검정)으로 그려서, 벽 뒤에 가려진 작품이 골라지지 않게 한다.
//  가려짐을 처리하려면 깊이 검사가 필요하므로 깊이 렌더 버퍼를 함께 붙인다 (11강 p.10).
// ---------------------------------------------------------------------------

var pickFramebuffer = null;
var pickTexture = null, pickDepth = null;
var pickWidth = 0, pickHeight = 0;

function ensurePickBuffer()
{
    if ( pickFramebuffer && pickWidth === canvas.width && pickHeight === canvas.height ) return;

    // 창 크기가 바뀌면 같은 크기로 다시 만든다
    if ( pickFramebuffer ) {
        gl.deleteFramebuffer( pickFramebuffer );
        gl.deleteTexture( pickTexture );
        gl.deleteRenderbuffer( pickDepth );
    }
    pickWidth = canvas.width;
    pickHeight = canvas.height;

    pickTexture = gl.createTexture();
    gl.bindTexture( gl.TEXTURE_2D, pickTexture );
    gl.texImage2D( gl.TEXTURE_2D, 0, gl.RGBA, pickWidth, pickHeight, 0, gl.RGBA, gl.UNSIGNED_BYTE, null );
    // 화면 크기는 2의 거듭제곱이 아니므로 밉맵 없이, CLAMP_TO_EDGE로 둔다 (WebGL 1.0 조건)
    gl.texParameteri( gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST );
    gl.texParameteri( gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST );
    gl.texParameteri( gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE );
    gl.texParameteri( gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE );

    pickDepth = gl.createRenderbuffer();
    gl.bindRenderbuffer( gl.RENDERBUFFER, pickDepth );
    gl.renderbufferStorage( gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, pickWidth, pickHeight );

    pickFramebuffer = gl.createFramebuffer();
    gl.bindFramebuffer( gl.FRAMEBUFFER, pickFramebuffer );
    gl.framebufferTexture2D( gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, pickTexture, 0 );
    gl.framebufferRenderbuffer( gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, pickDepth );

    var status = gl.checkFramebufferStatus( gl.FRAMEBUFFER );
    if ( status !== gl.FRAMEBUFFER_COMPLETE ) console.log( "pick framebuffer not complete: " + status );
    gl.bindFramebuffer( gl.FRAMEBUFFER, null );
}

// (x, y)는 캔버스 픽셀 좌표 (y는 아래에서 위로). 작품 번호를 돌려주고, 없으면 0
function pickExhibit( x, y )
{
    ensurePickBuffer();
    gl.bindFramebuffer( gl.FRAMEBUFFER, pickFramebuffer );
    gl.viewport( 0, 0, pickWidth, pickHeight );
    gl.clearColor( 0.0, 0.0, 0.0, 0.0 );
    gl.clear( gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT );

    drawScene( true );

    var color = new Uint8Array( 4 );
    gl.readPixels( x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, color );

    gl.bindFramebuffer( gl.FRAMEBUFFER, null );
    gl.viewport( 0, 0, canvas.width, canvas.height );
    return color[0];
}
