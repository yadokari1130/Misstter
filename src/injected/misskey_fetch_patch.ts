const isCreateTweetUrl = (requestUrl: string) =>
    /(?:\/|[?&]operationName=)CreateTweet\b/i.test(requestUrl);

const extractAndNotifyTweetId = (json: any) => {
    const tweetResults = json?.data?.create_tweet?.tweet_results;
    const restId = tweetResults?.result?.rest_id ?? tweetResults?.rest_id;

    if (restId) {
        window.postMessage({
            type: 'MISSTTER_TWEET_CREATED',
            tweetId: String(restId),
        }, '*');
    } else {
        console.warn('[Misstter] CreateTweetレスポンスからrest_idを取得できませんでした', json);
    }
};

const initMisskeyFetchPatch = () => {
    if ((window as any).__misstter_fetch_patch_installed) return;
    (window as any).__misstter_fetch_patch_installed = true;
    
    const originalFetch = window.fetch;

    window.fetch = async (...args) => {
        const url = args[0] as string | URL | Request;
        const requestUrl = typeof url === 'string' ? url : (url instanceof URL ? url.toString() : url.url);

        const isCreateTweet = isCreateTweetUrl(requestUrl);

        const response = await originalFetch.apply(window, args);

        if (isCreateTweet) {
            try {
                const clonedResponse = response.clone();
                const json = await clonedResponse.json();
                extractAndNotifyTweetId(json);
            } catch (err) {
                console.error('[Misstter] Error parsing CreateTweet response:', err);
            }
        }

        return response;
    };
    
    const originalXHR = window.XMLHttpRequest.prototype.open;
    window.XMLHttpRequest.prototype.open = function(method: string, url: string | URL) {
        const requestUrl = typeof url === 'string' ? url : url.toString();
        if (isCreateTweetUrl(requestUrl)) {
            this.addEventListener('load', function(this: XMLHttpRequest) {
                try {
                    const json = this.responseType === 'json' ? this.response : JSON.parse(this.responseText);
                    extractAndNotifyTweetId(json);
                } catch (err) {
                    console.error('[Misstter] Error parsing CreateTweet XHR response:', err);
                }
            });
        }
        return originalXHR.apply(this, arguments as any);
    };
};

initMisskeyFetchPatch();
