<script lang="ts">
	import { Render } from '$lib/index.js';
	import { getContext } from 'svelte';
	import { on } from 'svelte/events';

	let {
		children,
		show = $bindable(false),
		panel = $bindable<HTMLElement | null>(null),
		remap,

		...rest
	} = $props();

	const config = getContext<{ vibrate: boolean }>('config');
	const scrollableOverflowValues = new Set(['auto', 'scroll', 'overlay']);

	const findVerticalScrollParent = (
		target: EventTarget | null,
		boundary: HTMLElement
	): HTMLElement | null => {
		if (!(target instanceof Element)) return null;

		for (let node: Element | null = target; node && node !== boundary; node = node.parentElement) {
			if (!(node instanceof HTMLElement)) continue;
			const { overflowY } = getComputedStyle(node);
			if (node.scrollHeight > node.clientHeight + 1 && scrollableOverflowValues.has(overflowY)) {
				return node;
			}
		}

		return null;
	};

	let delta = $state(0),
		dx = $state(0);
	let tr = $derived(delta || dx);
	let scroller = $state<HTMLDivElement | null>(null);

	const remapMouseEventTypes = [
		'click',
		'auxclick',
		'dblclick',
		'contextmenu',
		'mousedown',
		'mouseup',
		'mousemove',
		'mouseover',
		'mouseout',
		'mouseenter',
		'mouseleave',
		'wheel',
		'touchstart',
		'touchmove',
		'touchend',
		'touchcancel',
		'pointerdown',
		'pointerup',
		'pointermove',
		'pointerover',
		'pointerout',
		'pointerenter',
		'pointerleave',
		'pointercancel'
	] as const;

	const cloneEvent = (event: Event): Event => {
		try {
			const EventConstructor = event.constructor as new (
				type: string,
				eventInitDict?: EventInit
			) => Event;
			return new EventConstructor(event.type, event as any);
		} catch {
			return new Event(event.type, {
				bubbles: event.bubbles,
				cancelable: event.cancelable,
				composed: event.composed
			});
		}
	};

	$effect(() => {
		if (!panel) return;
		let from = 0,
			fx = 0,
			lastY = 0,
			scrollParent: HTMLElement | null = null,
			run = false,
			vib = false;
		const handlers = [
			on(panel, 'touchstart', (e) => {
				if (!panel) return;
				e.stopPropagation();
				const { clientY, clientX } = e.touches[0];
				const { top, left } = panel.getBoundingClientRect();
				from = clientY - top;
				fx = clientX - left;
				lastY = clientY;
				scrollParent = scroller?.contains(e.target as Node)
					? findVerticalScrollParent(e.target, scroller)
					: null;
				run = true;
				vib = false;
			}),
			on(panel, 'touchmove', (e) => {
				if (!panel) return;
				e.stopPropagation();
				if (!run) return;
				const { clientY, clientX } = e.touches[0];
				const moveY = clientY - lastY;
				lastY = clientY;
				if (scrollParent && (moveY < 0 || (moveY > 0 && scrollParent.scrollTop > 0))) {
					run = false;
					return;
				}
				if (scroller && scroller.scrollTop > 0) {
					run = false;
					return;
				}
				const { top, left } = panel.getBoundingClientRect();
				if (delta + clientY - top - from > 0) e.preventDefault();
				delta = Math.max(0, delta + clientY - top - from);
				if (delta > 10 && !vib) {
					if (config?.vibrate && typeof navigator.vibrate === 'function') navigator.vibrate(5);
					vib = true;
				}
				dx = dx + clientX - left - fx;
			}),
			on(panel, 'touchend', (e) => {
				e.stopPropagation();
				run = false;
				if (delta > 100) show = false;
				else {
					const ret = () => {
						delta *= 0.8;
						dx *= 0.8;
						if (Math.abs(dx) < 0.1) dx = 0;
						if (delta < 1) delta = 0;
						if (delta || dx) requestAnimationFrame(ret);
					};
					requestAnimationFrame(ret);
				}
			})
		];
		return () => handlers.forEach((h) => h());
	});

	const vx = $derived(dx > 0 ? Math.pow(dx, 0.3) : -Math.pow(-dx, 0.3));

	let root = $state<HTMLDivElement | null>(null);
	let scrim = $state<HTMLDivElement | null>(null);

	$effect(() => {
		if (!root || !remap) return;
		const to = root;
		const fromList = [panel, scrim].filter((it): it is HTMLElement => !!it);
		if (!fromList.length) return;
		// Rebuild mouse/pointer bubbling across remapped DOM boundaries.
		const handlers = fromList.flatMap((from) =>
			remapMouseEventTypes.map((type) =>
				on(from, type, (event) => {
					event.stopPropagation();
					const forwarded = cloneEvent(event);
					if (from === panel) {
						(forwarded as Event & { __paperRemapForwarded?: boolean }).__paperRemapForwarded = true;
					}
					const canceled = !to.dispatchEvent(forwarded);
					if (canceled && event.cancelable) event.preventDefault();
				})
			)
		);
		return () => handlers.forEach((off) => off());
	});

	$effect(() => {
		if (!panel || !scrim || !root) return;
		if (remap) {
			document.body.appendChild(scrim);
			document.body.appendChild(panel);
		}

		return () => {
			if (remap) {
				(root as HTMLDivElement).appendChild(scrim as any);
				(root as HTMLDivElement).appendChild(panel as any);
			}
		};
	});

	$effect(() => {
		let _ = show;
		if (config?.vibrate && typeof navigator.vibrate === 'function') navigator.vibrate(10);
	});
</script>

<div class="root" bind:this={root}>
	<div class="scrim" class:remap bind:this={scrim} class:show></div>
	<main
		{...rest}
		class:remap
		class:hide={!show}
		style:--delta="{delta}px"
		style:--dx="{vx}px"
		class:tr
		bind:this={panel}
	>
		<div class="line">
			<div class="handle"></div>
		</div>
		<div class="scroll" bind:this={scroller}><Render {children} /></div>
	</main>
</div>

<style>
	.scrim {
		position: fixed;
		top: 0;
		left: 0;
		right: 0;
		bottom: 0;
		background: var(--sheet-scrim, rgba(0, 0, 0, 0.5));
		-webkit-backdrop-filter: var(--sheet-scrim-backdrop, none);
		backdrop-filter: var(--sheet-scrim-backdrop, none);
		z-index: 2;
		opacity: 0;
		transition: opacity 0.2s;
		animation: fade 0.2s;

		&.show {
			opacity: 1;
		}
	}

	.line {
		width: 100%;
		height: var(--sheet-handle-area, 12px);
		display: flex;
		align-items: center;
		justify-content: center;
		flex: none;

		& .handle {
			height: var(--sheet-handle-height, 4px);
			width: var(--sheet-handle-width, 48px);
			border-radius: calc(var(--sheet-handle-height, 4px) / 2);
			background: var(--sheet-handle-color, var(--on-surface));
			opacity: var(--sheet-handle-opacity, 0.5);
		}
	}

	/* Scrolls below the handle, so that nothing has to cover it on a translucent sheet. */
	.scroll {
		min-height: 0;
		padding-bottom: var(--sheet-padding-bottom, 0px);
		overflow-y: auto;
		overscroll-behavior: contain;
	}

	main {
		display: flex;
		flex-direction: column;
		box-shadow: var(
			--sheet-shadow,
			0 0 10px color-mix(in srgb, var(--on-surface) 16%, transparent)
		);
		background: var(--sheet-background, var(--surface));
		-webkit-backdrop-filter: var(--sheet-backdrop, none);
		backdrop-filter: var(--sheet-backdrop, none);
		animation: show var(--sheet-enter, 0.15s cubic-bezier(0, 0.75, 0.25, 1));
		position: fixed;
		/* The overhang fills the gap below when an overshooting --sheet-enter lifts the sheet. */
		box-sizing: content-box;
		padding-bottom: var(--sheet-overhang, 0px);
		bottom: calc(var(--sheet-inset, 12px) - var(--sheet-overhang, 0px));
		left: var(--sheet-inset, 12px);
		right: var(--sheet-inset, 12px);
		max-height: var(--sheet-max-height, calc(100% - 24px));
		border-radius: var(--sheet-radius, 12px);
		z-index: 3;
		overflow: hidden;

		&.tr {
			transform: translate(calc(var(--dx) * var(--sheet-sway, 1)), var(--delta));
		}

		&.hide {
			animation: hide 0.2s cubic-bezier(1, 0, 0.67, 1) forwards;
		}
	}

	.remap {
		z-index: 999999999;
	}

	@keyframes fade {
		from {
			opacity: 0;
		}
		to {
			opacity: 1;
		}
	}

	@keyframes show {
		from {
			transform: translate(0, 100%);
		}
		to {
			transform: translate(calc(var(--dx) * var(--sheet-sway, 1)), 0);
		}
	}

	@keyframes hide {
		from {
			transform: translate(calc(var(--dx) * var(--sheet-sway, 1)), var(--delta));
		}
		to {
			transform: translate(0, 100%);
		}
	}
</style>
