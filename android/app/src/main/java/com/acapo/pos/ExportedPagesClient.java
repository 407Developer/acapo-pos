package com.acapo.pos;

import android.net.Uri;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;
import java.util.Map;

class ExportedPagesClient extends BridgeWebViewClient {

    ExportedPagesClient(Bridge bridge) {
        super(bridge);
    }

    @Override
    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        Uri url = request.getUrl();
        String path = url.getPath();
        boolean isPage = "localhost".equals(url.getHost()) && path != null && path.endsWith("/");
        return super.shouldInterceptRequest(view, isPage ? new PageRequest(request) : request);
    }

    private record PageRequest(WebResourceRequest request) implements WebResourceRequest {
        @Override
        public Uri getUrl() {
            return request.getUrl().buildUpon().appendPath("index.html").build();
        }

        @Override
        public boolean isForMainFrame() {
            return request.isForMainFrame();
        }

        @Override
        public boolean isRedirect() {
            return request.isRedirect();
        }

        @Override
        public boolean hasGesture() {
            return request.hasGesture();
        }

        @Override
        public String getMethod() {
            return request.getMethod();
        }

        @Override
        public Map<String, String> getRequestHeaders() {
            return request.getRequestHeaders();
        }
    }
}
