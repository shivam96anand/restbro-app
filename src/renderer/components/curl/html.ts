export function setupHtmlPreview(container: HTMLElement, body: string): void {
  const wrapper = document.createElement('div');
  wrapper.style.cssText =
    'width:100%;height:100%;display:flex;flex-direction:column;';

  const tabBar = document.createElement('div');
  tabBar.className = 'curl-tool__html-tabs';
  tabBar.innerHTML = `
      <button class="curl-tool__html-tab active" data-html-tab="preview">Preview</button>
      <button class="curl-tool__html-tab" data-html-tab="source">Source</button>
    `;
  wrapper.appendChild(tabBar);

  const previewPane = document.createElement('div');
  previewPane.style.cssText = 'flex:1;min-height:0;overflow:auto;';
  previewPane.dataset.htmlContent = 'preview';
  const iframe = document.createElement('iframe');
  iframe.setAttribute('sandbox', '');
  iframe.style.cssText =
    'width:100%;height:100%;border:none;color-scheme:light;background:Canvas;';
  iframe.srcdoc = body;
  previewPane.appendChild(iframe);
  wrapper.appendChild(previewPane);

  const sourcePane = document.createElement('pre');
  sourcePane.className = 'curl-tool__response-body';
  sourcePane.style.display = 'none';
  sourcePane.dataset.htmlContent = 'source';
  sourcePane.textContent = body;
  wrapper.appendChild(sourcePane);

  tabBar.querySelectorAll('.curl-tool__html-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      tabBar
        .querySelectorAll('.curl-tool__html-tab')
        .forEach((t) => t.classList.remove('active'));
      tab.classList.add('active');
      const target = (tab as HTMLElement).dataset.htmlTab;
      previewPane.style.display = target === 'preview' ? '' : 'none';
      sourcePane.style.display = target === 'source' ? '' : 'none';
    });
  });

  container.appendChild(wrapper);
}
