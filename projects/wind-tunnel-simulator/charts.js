/**
 * HiDPI Canvas Dual-Chart Renderer
 * - Chart 1: MPG / MPGe Efficiency vs. Speed (15 - 100 mph) for up to 6 peer vehicles
 * - Chart 2: Aerodynamic Drag Power (hp, v^3) or Force (lbf, v^2) vs. Speed (0 - 100 mph)
 * - Smart Y-axis scaling for EVs vs. Gas/Hybrids + click/drag speed scrubbing
 */
(function (root) {
  'use strict';

  function getCurveColor(curveOrCfg, palette) {
    return (
      curveOrCfg.bodyColor ||
      (palette.vehicles && palette.vehicles[curveOrCfg.id]) ||
      '#3b82f6'
    );
  }

  function getChartPadding(width) {
    if (width < 440) {
      return { left: 38, right: 12, top: 18, bottom: 28 };
    }
    return { left: 50, right: 18, top: 20, bottom: 34 };
  }

  function bindScrubInteraction(canvas, minSpeed, maxSpeed, padLeft, padRight, onSpeedChange) {
    let dragging = false;

    function speedFromEvent(ev) {
      const rect = canvas.getBoundingClientRect();
      const pad = getChartPadding(rect.width);
      const effLeft = typeof padLeft === 'number' ? Math.min(padLeft, pad.left) : pad.left;
      const effRight = typeof padRight === 'number' ? Math.min(padRight, pad.right) : pad.right;
      const plotW = Math.max(1, rect.width - effLeft - effRight);
      const x = Math.max(0, Math.min(plotW, ev.clientX - rect.left - effLeft));
      const raw = minSpeed + (x / plotW) * (maxSpeed - minSpeed);
      return Math.round(Math.max(0, Math.min(100, raw)));
    }

    canvas.addEventListener('pointerdown', (ev) => {
      dragging = true;
      if (ev.pointerType !== 'touch' && canvas.setPointerCapture) {
        canvas.setPointerCapture(ev.pointerId);
      }
      onSpeedChange(speedFromEvent(ev));
    });

    canvas.addEventListener('pointermove', (ev) => {
      if (!dragging) return;
      onSpeedChange(speedFromEvent(ev));
    });

    const stop = () => { dragging = false; };
    canvas.addEventListener('pointerup', stop);
    canvas.addEventListener('pointercancel', stop);
  }

  function renderSpeedChart(canvas, opts) {
    const {
      AeroPhysics,
      activeVehicleId,
      vehicleIds,
      speedMph,
      physicsOptions,
      palette,
      kind, // 'mpg' | 'power' | 'force'
      legendEl,
    } = opts;

    const dpr = window.devicePixelRatio || 1;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (width <= 0 || height <= 0) return;

    const targetW = Math.round(width * dpr);
    const targetH = Math.round(height * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const compact = width < 440;
    const useDomLegend = Boolean(legendEl && width < 480);
    const pad = getChartPadding(width);
    const plotW = Math.max(10, width - pad.left - pad.right);
    const plotH = Math.max(10, height - pad.top - pad.bottom);

    const minX = kind === 'mpg' ? 15 : 0;
    const maxX = 100;

    const ids = Array.isArray(vehicleIds) && vehicleIds.length
      ? vehicleIds
      : AeroPhysics.getChartPeers(activeVehicleId, 'all');

    const curves = ids.map((id) =>
      AeroPhysics.computeCurve(id, physicsOptions, minX, maxX, 1)
    );

    const activeCurve = curves.find((c) => c.config.id === activeVehicleId) || curves[0];
    const activeIsEv = Boolean(
      kind === 'mpg' &&
      activeCurve &&
      activeCurve.config.isElectric &&
      !(physicsOptions && physicsOptions.isolateShape)
    );

    let yMax = 0;
    if (activeIsEv) {
      let activePeak = 0;
      for (const pt of activeCurve.points) {
        if (pt.mpg > activePeak) activePeak = pt.mpg;
      }
      for (const c of curves) {
        let curvePeak = 0;
        for (const pt of c.points) {
          if (pt.mpg > curvePeak) curvePeak = pt.mpg;
        }
        if (curvePeak <= activePeak * 1.05 && curvePeak > yMax) {
          yMax = curvePeak;
        }
      }
      yMax = Math.max(yMax, activePeak);
    } else {
      for (const c of curves) {
        if (kind === 'mpg' && c.config.isElectric && !(physicsOptions && physicsOptions.isolateShape)) {
          continue;
        }
        for (const pt of c.points) {
          const val = kind === 'mpg' ? pt.mpg : kind === 'power' ? pt.dragHp : pt.dragLbf;
          if (val > yMax) yMax = val;
        }
      }
    }

    const niceStep = kind === 'mpg' ? (activeIsEv ? (yMax > 300 ? 200 : 25) : 10) : kind === 'power' ? 25 : 100;
    yMax = Math.max(niceStep, Math.ceil((yMax * 1.12) / niceStep) * niceStep);

    const xToPx = (mph) => pad.left + ((mph - minX) / (maxX - minX)) * plotW;
    const yToPx = (val) => pad.top + plotH - (val / yMax) * plotH;

    // Gridlines
    ctx.font = compact ? '10px ui-sans-serif, system-ui, sans-serif' : '11px ui-sans-serif, system-ui, sans-serif';
    ctx.lineWidth = 1;
    const yTicks = 5;
    for (let i = 0; i <= yTicks; i++) {
      const val = (yMax * i) / yTicks;
      const y = yToPx(val);
      ctx.strokeStyle = palette.grid;
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(pad.left + plotW, y);
      ctx.stroke();

      ctx.fillStyle = palette.muted;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(Math.round(val).toString(), pad.left - (compact ? 6 : 8), y);
    }

    const xTicks = kind === 'mpg' ? [15, 35, 55, 75, 100] : [0, 25, 50, 75, 100];
    for (let i = 0; i < xTicks.length; i++) {
      const mph = xTicks[i];
      const x = xToPx(mph);
      ctx.strokeStyle = palette.grid;
      ctx.beginPath();
      ctx.moveTo(x, pad.top);
      ctx.lineTo(x, pad.top + plotH);
      ctx.stroke();

      ctx.fillStyle = palette.muted;
      ctx.textAlign = i === xTicks.length - 1 && compact ? 'right' : 'center';
      ctx.textBaseline = 'top';
      const label = compact ? (i === xTicks.length - 1 ? `${mph} mph` : String(mph)) : `${mph} mph`;
      ctx.fillText(label, x, pad.top + plotH + 7);
    }

    if (kind === 'mpg') {
      const refX = xToPx(55);
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = palette.muted;
      ctx.globalAlpha = 0.55;
      ctx.beginPath();
      ctx.moveTo(refX, pad.top);
      ctx.lineTo(refX, pad.top + plotH);
      ctx.stroke();
      ctx.restore();

      ctx.fillStyle = palette.muted;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(compact ? '55 mph' : '55 mph ref', refX + 4, pad.top + 4);
    }

    // Draw inactive curves first, then active vehicle bold with area fill (clipped inside plot box)
    const ordered = [...curves].sort((a, b) =>
      a.config.id === activeVehicleId ? 1 : b.config.id === activeVehicleId ? -1 : 0
    );

    ctx.save();
    ctx.beginPath();
    ctx.rect(pad.left, pad.top, plotW, plotH);
    ctx.clip();

    for (const curve of ordered) {
      const isActive = curve.config.id === activeVehicleId;
      const color = getCurveColor(curve.config, palette);

      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = isActive ? 3 : 1.75;
      ctx.globalAlpha = isActive ? 1 : 0.68;
      ctx.beginPath();

      curve.points.forEach((pt, idx) => {
        const val = kind === 'mpg' ? pt.mpg : kind === 'power' ? pt.dragHp : pt.dragLbf;
        const px = xToPx(pt.speedMph);
        const py = yToPx(val);
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();

      if (isActive && curve.points.length > 1) {
        ctx.lineTo(xToPx(curve.points[curve.points.length - 1].speedMph), pad.top + plotH);
        ctx.lineTo(xToPx(curve.points[0].speedMph), pad.top + plotH);
        ctx.closePath();
        const grad = ctx.createLinearGradient(0, pad.top, 0, pad.top + plotH);
        grad.addColorStop(0, color + '36');
        grad.addColorStop(1, color + '02');
        ctx.fillStyle = grad;
        ctx.fill();
      }
      ctx.restore();

      if (isActive && kind === 'mpg') {
        let peakPt = curve.points[0];
        for (const pt of curve.points) {
          if (pt.mpg > peakPt.mpg) peakPt = pt;
        }
        const pkX = xToPx(peakPt.speedMph);
        const pkY = yToPx(peakPt.mpg);
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(pkX, pkY, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = palette.text;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        const labelX = Math.max(pad.left + 44, Math.min(pad.left + plotW - 44, pkX));
        ctx.fillText(`Peak ${peakPt.mpg.toFixed(1)} @ ${peakPt.speedMph}`, labelX, Math.max(pad.top + 12, pkY - 7));
      }
    }

    const clampedMph = Math.max(minX, Math.min(maxX, speedMph));
    const cursorX = xToPx(clampedMph);
    ctx.save();
    ctx.strokeStyle = palette.text;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(cursorX, pad.top);
    ctx.lineTo(cursorX, pad.top + plotH);
    ctx.stroke();
    ctx.restore();

    const activeVals = ids.map((id) => {
      const m = AeroPhysics.computeMetrics(id, clampedMph, physicsOptions);
      const val = kind === 'mpg' ? m.mpg : kind === 'power' ? m.dragHp : m.dragLbf;
      return {
        id,
        name: m.config.shortName,
        val,
        isElectric: m.config.isElectric,
        color: getCurveColor(m.config, palette),
      };
    });

    for (const item of activeVals) {
      const py = yToPx(item.val);
      const isAct = item.id === activeVehicleId;
      ctx.fillStyle = item.color;
      ctx.beginPath();
      ctx.arc(cursorX, py, isAct ? 5.5 : 3.5, 0, Math.PI * 2);
      ctx.fill();
      if (isAct) {
        ctx.strokeStyle = palette.surface;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    }
    ctx.restore();

    if (useDomLegend) {
      // Compact cursor speed pill inside canvas + multi-column DOM legend below canvas
      ctx.font = 'bold 10px ui-monospace, SFMono-Regular, Menlo, monospace';
      const pillText = `@ ${clampedMph} mph`;
      const pillW = ctx.measureText(pillText).width + 12;
      const pillH = 18;
      const pillX = Math.max(pad.left + 4, Math.min(pad.left + plotW - pillW - 4, cursorX - pillW / 2));
      const pillY = pad.top + 4;
      ctx.fillStyle = palette.tooltipBg;
      ctx.strokeStyle = palette.border;
      ctx.lineWidth = 1;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(pillX, pillY, pillW, pillH, 5);
      else ctx.rect(pillX, pillY, pillW, pillH);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = palette.text;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(pillText, pillX + pillW / 2, pillY + pillH / 2);

      legendEl.hidden = false;
      legendEl.innerHTML = activeVals
        .map((item) => {
          const unit = kind === 'mpg' ? (item.isElectric ? 'MPGe' : 'MPG') : kind === 'power' ? 'hp' : 'lbf';
          const act = item.id === activeVehicleId ? ' data-active="true"' : '';
          return `<div class="chart-legend-item"${act}>
            <span class="vehicle-dot" style="background: ${item.color}"></span>
            <span class="chart-legend-name">${item.name}</span>
            <span class="chart-legend-val">${item.val.toFixed(1)} ${unit}</span>
          </div>`;
        })
        .join('');
    } else {
      if (legendEl) legendEl.hidden = true;
      const rowH = 14;
      const headerText = `@ ${clampedMph} mph`;
      ctx.font = 'bold 10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
      let maxTextW = ctx.measureText(headerText).width;

      ctx.font = '10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
      const rows = activeVals.map((item) => {
        const unit = kind === 'mpg' ? (item.isElectric ? 'MPGe' : 'MPG') : kind === 'power' ? 'hp' : 'lbf';
        const line = `${item.name}: ${item.val.toFixed(1)} ${unit}`;
        const w = ctx.measureText(line).width;
        if (w > maxTextW) maxTextW = w;
        return { item, line };
      });

      const boxW = Math.min(plotW - 12, Math.max(156, Math.ceil(maxTextW) + 28));
      const boxH = 22 + rows.length * rowH;
      const desiredBoxX = kind === 'mpg' ? pad.left + plotW - boxW - 6 : pad.left + 8;
      const boxX = Math.max(pad.left + 6, Math.min(pad.left + plotW - boxW - 6, desiredBoxX));
      const boxY = pad.top + 6;

      ctx.fillStyle = palette.tooltipBg;
      ctx.strokeStyle = palette.border;
      ctx.lineWidth = 1;
      ctx.beginPath();
      if (ctx.roundRect) {
        ctx.roundRect(boxX, boxY, boxW, boxH, 8);
      } else {
        ctx.rect(boxX, boxY, boxW, boxH);
      }
      ctx.fill();
      ctx.stroke();

      ctx.font = 'bold 10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillStyle = palette.text;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(headerText, boxX + 8, boxY + 5, Math.max(20, boxW - 16));

      ctx.font = '10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
      rows.forEach(({ item, line }, idx) => {
        const rowY = boxY + 20 + idx * rowH;
        ctx.fillStyle = item.color;
        ctx.fillRect(boxX + 8, rowY + 2, 7, 7);
        ctx.fillStyle = item.id === activeVehicleId ? palette.text : palette.muted;
        ctx.fillText(line, boxX + 19, rowY, Math.max(20, boxW - 26));
      });
    }
  }

  const AeroCharts = {
    getChartPadding,
    bindScrubInteraction,
    renderSpeedChart,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = AeroCharts;
  } else {
    root.AeroCharts = AeroCharts;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
