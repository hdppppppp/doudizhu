// Shipped in the APK, excluded from patches. Runs before SystemJS or application modules.
(function () {
    'use strict';
    try {
        var bridge = new JavascriptJavaBridge();
        var result = JSON.parse(bridge.callStaticMethod('com/cocos/game/HotUpdates', 'prepare', '()Ljava/lang/String;'));
        if (result.root) {
            var paths = jsb.fileUtils.getSearchPaths();
            jsb.fileUtils.setSearchPaths([result.root].concat(paths.filter(function (path) { return path !== result.root; })));
        }
        // Registered after cc is available, before game.init()/game.run().
        globalThis.__rongxiaConfirmUpdate = function (cc) {
            cc.director.once(cc.DirectorEvent.AFTER_SCENE_LAUNCH, function () {
                cc.director.once(cc.DirectorEvent.AFTER_DRAW, function () {
                    bridge.callStaticMethod('com/cocos/game/HotUpdates', 'confirm', '()V');
                });
            });
        };
    } catch (error) {
        console.error('[RongxiaHotUpdate] Bundled fallback: ' + error);
    }
})();
