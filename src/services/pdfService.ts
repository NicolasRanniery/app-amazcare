import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';

function printHtmlOnWeb(htmlContent: string): Promise<void> {
  return new Promise((resolve) => {
    if (typeof document === 'undefined' || typeof window === 'undefined') {
      resolve();
      return;
    }

    const PRINT_ROOT_ID = 'amazcare-print-root';
    const PRINT_STYLE_ID = 'amazcare-print-style';

    // Remove instâncias anteriores se existirem
    document.getElementById(PRINT_ROOT_ID)?.remove();
    document.getElementById(PRINT_STYLE_ID)?.remove();

    // Extrai estilos e corpo do HTML gerado pelo relatório
    const styleMatches = Array.from(
      htmlContent.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)
    );
    const extractedCss = styleMatches
      .map((m) => m[1])
      .join('\n')
      // Escopa seletores globais de body para o container do relatório
      .replace(/\bbody\s*\{/g, `#${PRINT_ROOT_ID} {`);

    const bodyMatch = /<body[^>]*>([\s\S]*?)<\/body>/i.exec(htmlContent);
    const bodyHtml = bodyMatch ? bodyMatch[1] : htmlContent;

    const styleEl = document.createElement('style');
    styleEl.id = PRINT_STYLE_ID;
    styleEl.textContent = `
      @media screen {
        #${PRINT_ROOT_ID} {
          display: none !important;
        }
      }
      @media print {
        html, body {
          margin: 0 !important;
          padding: 0 !important;
          background: #FFFFFF !important;
          height: auto !important;
          min-height: auto !important;
          overflow: visible !important;
        }
        body > *:not(#${PRINT_ROOT_ID}) {
          display: none !important;
        }
        #${PRINT_ROOT_ID} {
          display: block !important;
          position: static !important;
          width: 100% !important;
          background: #FFFFFF !important;
          color: #10243A !important;
        }
        @page {
          size: A4;
          margin: 14mm;
        }
      }
      ${extractedCss}
    `;

    const printContainer = document.createElement('div');
    printContainer.id = PRINT_ROOT_ID;
    printContainer.innerHTML = bodyHtml;

    document.head.appendChild(styleEl);
    document.body.appendChild(printContainer);

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      window.removeEventListener('afterprint', cleanup);
      document.getElementById(PRINT_ROOT_ID)?.remove();
      document.getElementById(PRINT_STYLE_ID)?.remove();
      resolve();
    };

    window.addEventListener('afterprint', cleanup);

    // Pequeno atraso para garantir aplicação do CSS antes de abrir o diálogo de PDF
    setTimeout(() => {
      try {
        window.print();
      } finally {
        // Fallback caso o navegador não dispare afterprint em alguns PWAs
        setTimeout(cleanup, 1500);
      }
    }, 80);
  });
}

export const pdfService = {
  async generateAndSharePdf(htmlContent: string): Promise<string> {
    try {
      if (Platform.OS === 'web') {
        await printHtmlOnWeb(htmlContent);
        return 'web-print';
      }

      const { uri } = await Print.printToFileAsync({
        html: htmlContent,
      });

      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(uri, {
          UTI: '.pdf',
          mimeType: 'application/pdf',
          dialogTitle: 'Compartilhar Relatório Clínico AMAZCARE',
        });
      }

      return uri;
    } catch (error) {
      console.error('Erro ao gerar relatório em PDF:', error);
      throw error;
    }
  },
};
