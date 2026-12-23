'use strict';
function clampZoom({zoom=1,x=0,y=0},width,height,stageWidth,stageHeight){zoom=Math.max(1,Math.min(5,Number(zoom)||1));const maxX=Math.max(0,(width*zoom-stageWidth)/2),maxY=Math.max(0,(height*zoom-stageHeight)/2);return{zoom,x:Math.max(-maxX,Math.min(maxX,Number(x)||0)),y:Math.max(-maxY,Math.min(maxY,Number(y)||0))};}
function zoomAt(state,target,point,dimensions){const zoom=Math.max(1,Math.min(5,target));const factor=zoom/Math.max(1,state.zoom);return clampZoom({zoom,x:point.x-(point.x-state.x)*factor,y:point.y-(point.y-state.y)*factor},...dimensions);}
const ZoomApi={clampZoom,zoomAt};if(typeof module!=='undefined'&&module.exports)module.exports=ZoomApi;if(typeof window!=='undefined')window.PexiovZoom=ZoomApi;
