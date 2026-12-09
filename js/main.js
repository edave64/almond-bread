const renderers = {
	'asm': {
		title: 'ASM.js Workers',
		query: 'asm',
		renderFunc: () => workerFunc('js/worker_asm.js'),
	},
	'webgl': {
		title: 'WebGL Shaders',
		query: 'webgl',
		renderFunc: async () => {
			const module = await import("./webgl_renderer.js");

			/**
			 * @param {DrawData} drawData
			 */
			return function (drawData) {
				var canvas = module.render(drawData);
				renderFinished({
					...drawData,
					image: canvas,
				});
			};
		}
	},
	'base': {
		title: 'Workers',
		query: '',
		renderFunc: () => workerFunc('js/worker_js.js'),
	}
}

// Always initialized, since base query is an empty string
const rendererKey = Object.keys(renderers).find(key => location.search.includes(renderers[key].query));

/** @type {HTMLCanvasElement} */
const canvas = document.createElement('canvas');
const nav = document.createElement('nav');
const select = document.createElement('select');
const reset = document.createElement('button');

for (const key in renderers) {
	const option = document.createElement('option');
	const renderer = renderers[key];
	option.setAttribute('value', key);
	option.innerText = renderer.title;
	select.appendChild(option);
}

select.value = rendererKey;
reset.textContent = 'Reset'
nav.appendChild(reset);
nav.appendChild(select);

document.body.replaceChildren(canvas, nav);

const ctx = canvas.getContext('2d');

const baseReMin = -2;
const baseImMin = -1.12;
const baseReMax = 0.47;
const baseImMax = 1.12;
const baseMaxBetrag = 2 * 2;
const baseIter = 1000;

const zoomFactor = 0.9;

let curReMin = baseReMin;
let curImMin = baseImMin;
let curReMax = baseReMax;
let curImMax = baseImMax;
let curMaxBetrag = baseMaxBetrag;
let curIter = baseIter;

const searchParams = new URLSearchParams(location.search.substring(1));
if (searchParams.has('reMin')) {
	curReMin = +searchParams.get('reMin')
}
if (searchParams.has('imMin')) {
	curImMin = +searchParams.get('imMin')
}
if (searchParams.has('reMax')) {
	curReMax = +searchParams.get('reMax')
}
if (searchParams.has('imMax')) {
	curImMax = +searchParams.get('imMax')
}

select.addEventListener('change', (e) => {
	location.href = '?' + renderers[select.value].query +
		'&reMin=' + curReMin +
		'&imMin=' + curImMin +
		'&reMax=' + curReMax +
		'&imMax=' + curImMax;
});

reset.addEventListener('click', () => {
	curReMin = baseReMin;
	curImMin = baseImMin;
	curReMax = baseReMax;
	curImMax = baseImMax;
	redraw();
})

const webglMatch = location.search.match(/[?&]webgl(&|$)/);

/** @type {DrawData | undefined} */
let lastTriggeredRenderData = undefined;
/** @type {(data: DrawData) => void} */
let triggerRender = (data) => { lastTriggeredRenderData = data };

(async () => {
	triggerRender = await renderers[rendererKey].renderFunc();
	if (lastTriggeredRenderData) {
		triggerRender(lastTriggeredRenderData);
	}
})()

/**
 * @type {{rMin: number, rMax: number, iMin: number, iMax: number, maxVal: number, maxIter: number, image: ImageBitmap}}
 */
let lastDrawn = null;
let queuedDraw = null;
let busy = false;
let time = 0;

window.addEventListener('wheel', (e) => {
	const factor = e.deltaY > 0 ? 1 / zoomFactor : zoomFactor;

	const wheelPosX = e.pageX / canvas.offsetWidth;
	const wheelPosY = e.pageY / canvas.offsetHeight;

	const v = aspectRatioFix();

	const iSpan = (v.iMax - v.iMin);
	const rSpan = (v.rMax - v.rMin);

	const rCenter = v.rMin + rSpan * wheelPosX;
	const iCenter = v.iMin + iSpan * wheelPosY;

	curImMax = iCenter + (v.iMax - iCenter) * factor;
	curImMin = iCenter - (iCenter - v.iMin) * factor;
	curReMax = rCenter + (v.rMax - rCenter) * factor;
	curReMin = rCenter - (rCenter - v.rMin) * factor;

	redraw();
	requestAnimationFrame(render);
});

let dragging = false;
let dragStartMinI = 0;
let dragStartMaxI = 0;
let dragStartMinR = 0;
let dragStartMaxR = 0;
let dragStartX = 0;
let dragStartY = 0;
const aaMatch = location.search.match(/[?&]aa=(\d+)/);
const aa = aaMatch ? +aaMatch[1] : 1;

window.addEventListener('mousedown', (e) => {
	dragging = true;

	const v = aspectRatioFix();

	dragStartMinI = v.iMin;
	dragStartMaxI = v.iMax;
	dragStartMinR = v.rMin;
	dragStartMaxR = v.rMax;
	dragStartX = e.pageX;
	dragStartY = e.pageY;
});

window.addEventListener('mousemove', (e) => {
	if (!dragging) return;

	const rRatio = canvas.offsetWidth / (dragStartMaxR - dragStartMinR);
	const iRatio = canvas.offsetHeight / (dragStartMaxI - dragStartMinI);

	const rDiff = (dragStartX - e.pageX) / rRatio;
	const iDiff = (dragStartY - e.pageY) / iRatio;

	curReMin = dragStartMinR + rDiff;
	curReMax = dragStartMaxR + rDiff;
	curImMin = dragStartMinI + iDiff;
	curImMax = dragStartMaxI + iDiff;

	redraw();
	requestAnimationFrame(render);
});

window.addEventListener('mouseup', (e) => {
	dragging = false;
});

window.addEventListener('mouseleave', (e) => {
	dragging = false;
});

window.addEventListener('resize', resized)
resized();

function redraw() {
	const drawData = {
		...aspectRatioFix(),
		maxVal: curMaxBetrag,
		maxIter: curIter,
		width: canvas.width,
		height: canvas.height,
	};

	if (busy) {
		queuedDraw = drawData;
		return;
	}

	time = Date.now();
	triggerRender(drawData);
	busy = true;
}

async function renderFinished(e) {
	const bitmap = await createImageBitmap(e.image);
	lastDrawn = e;
	lastDrawn.image = bitmap;
	requestAnimationFrame(render);

	console.log("Took:" + (Date.now() - time));
	if (queuedDraw) {
		time = Date.now();
		triggerRender(queuedDraw);
		queuedDraw = null;
	} else {
		busy = false;
	}
}

function render() {
	ctx.clearRect(0, 0, canvas.width, canvas.height);
	if (!lastDrawn) return;

	const {rMin, rMax, iMin, iMax} = aspectRatioFix();

	const rOffset = lastDrawn.rMin - rMin;
	const rWidth = lastDrawn.rMax - lastDrawn.rMin;
	const iOffset = lastDrawn.iMin - iMin;
	const iWidth = lastDrawn.iMax - lastDrawn.iMin;

	const rRatio = canvas.width / (rMax - rMin);
	const iRatio = canvas.height / (iMax - iMin);

	ctx.drawImage(lastDrawn.image, rOffset * rRatio, iOffset * iRatio, rWidth * rRatio, iWidth * iRatio);
	if (busy) {
		ctx.font = "bold 32px sans-serif"
		ctx.lineWidth = 4;
		ctx.strokeStyle = "#FFFFFF"
		ctx.strokeText("Calculating...", 8, 34);
		ctx.fillText("Calculating...", 8, 34)
	}
}

/**
 * A number, or a string containing a number.
 * @typedef {{ maxVal: number; maxIter: number; width: number; height: number; rMin: number; rMax: number; iMin: number; iMax: number;}} DrawData
 */

function aspectRatioFix() {
	let rMin = curReMin;
	let rMax = curReMax;
	let iMin = curImMin;
	let iMax = curImMax;

	const aspectRatio = canvas.width / canvas.height;
	let reSpan = rMax - rMin;
	const reCenter = (rMax + rMin) / 2;
	let imSpan = iMax - iMin;
	const imCenter = (iMax + iMin) / 2;
	const reImRatio = reSpan / imSpan;

	if (aspectRatio > reImRatio) {
		reSpan = imSpan * aspectRatio;
		rMin = reCenter - (reSpan / 2);
		rMax = rMin + reSpan;
	} else {
		imSpan = reSpan / aspectRatio;
		iMin = imCenter - (imSpan / 2);
		iMax = iMin + imSpan;
	}

	return {rMin, rMax, iMin, iMax}
}

function resized() {
	dragging = false;
	canvas.height = canvas.offsetHeight * window.devicePixelRatio * aa;
	canvas.width = canvas.offsetWidth * window.devicePixelRatio * aa;
	redraw();
	requestAnimationFrame(render);
}

/**
 * 
 * @param {string} url 
 * @returns {(drawData: DrawData) => void}
 */
function workerFunc(url) {
	const worker = new Worker(url);

	worker.addEventListener('message', function (e) {
		renderFinished(e.data);
	});

	return function triggerRender (drawData) {
		drawData.image = ctx.createImageData(drawData.width, drawData.height);
		worker.postMessage(drawData);
	}
}