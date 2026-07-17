import * as echarts from 'echarts';
import { useEffect, useRef } from 'react';
import { useTheme } from '../../lib/theme';

/** Thin ECharts wrapper: init, dispose, container-resize, theme awareness. */
export function EChart({ option, className }: { option: echarts.EChartsOption; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);
  const { dark } = useTheme();

  useEffect(() => {
    if (!ref.current) return;
    const chart = echarts.init(ref.current, dark ? 'dark' : undefined, { renderer: 'canvas' });
    chartRef.current = chart;
    const observer = new ResizeObserver(() => chart.resize());
    observer.observe(ref.current);
    return () => {
      observer.disconnect();
      chart.dispose();
      chartRef.current = null;
    };
  }, [dark]);

  useEffect(() => {
    chartRef.current?.setOption(
      { backgroundColor: 'transparent', ...option },
      { notMerge: true },
    );
  }, [option, dark]);

  return <div ref={ref} className={className ?? 'h-full w-full'} />;
}
