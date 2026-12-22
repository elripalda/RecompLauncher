// The test's stand-in for AltStore (play.cjs): the launcher asks it for the certificate that signs
// games the way it asks AltStore, and it answers with the same kind of link, once "Export" would have
// been pressed. The certificate is `cert.txt` in this app (base64), its password `password.txt`.
@import UIKit;

@interface Store : UIResponder <UIApplicationDelegate, UIWindowSceneDelegate>
@property (nonatomic, strong) UIWindow *window;
@end

static NSString *kept(NSString *name) {
    return [NSString stringWithContentsOfFile:[NSBundle.mainBundle pathForResource:name ofType:@"txt"] encoding:NSUTF8StringEncoding error:nil];
}

@implementation Store
- (UISceneConfiguration *)application:(UIApplication *)app configurationForConnectingSceneSession:(UISceneSession *)session options:(UISceneConnectionOptions *)options {
    UISceneConfiguration *c = [[UISceneConfiguration alloc] initWithName:nil sessionRole:session.role];
    c.delegateClass = Store.class;
    c.sceneClass = UIWindowScene.class;
    return c;
}
- (void)scene:(UIScene *)scene willConnectToSession:(UISceneSession *)session options:(UISceneConnectionOptions *)options {
    self.window = [[UIWindow alloc] initWithWindowScene:(UIWindowScene *)scene];
    UIViewController *page = [UIViewController new];
    page.view.backgroundColor = UIColor.systemTealColor;
    self.window.rootViewController = page;
    [self.window makeKeyAndVisible];
    [self scene:scene openURLContexts:options.URLContexts];
}
- (void)scene:(UIScene *)scene openURLContexts:(NSSet<UIOpenURLContext *> *)contexts {
    NSURL *asked = contexts.anyObject.URL;
    if (![asked.host isEqualToString:@"certificate"]) return;
    NSString *answer = nil;
    for (NSURLQueryItem *item in [NSURLComponents componentsWithURL:asked resolvingAgainstBaseURL:NO].queryItems)
        if ([item.name isEqualToString:@"callback_template"]) answer = item.value.stringByRemovingPercentEncoding;
    // As AltStore 2.3 does it: the certificate %-coded, the password as it was typed.
    NSMutableCharacterSet *plain = NSCharacterSet.URLQueryAllowedCharacterSet.mutableCopy;
    [plain removeCharactersInString:@";/?:@&=+$, "];
    answer = [answer stringByReplacingOccurrencesOfString:@"$(BASE64_CERT)" withString:[kept(@"cert") stringByAddingPercentEncodingWithAllowedCharacters:plain]];
    answer = [answer stringByReplacingOccurrencesOfString:@"$(PASSWORD)" withString:kept(@"password")];
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 2 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{
        [UIApplication.sharedApplication openURL:[NSURL URLWithString:answer] options:@{} completionHandler:nil];
    });
}
@end

int main(int argc, char *argv[]) {
    return UIApplicationMain(argc, argv, nil, NSStringFromClass(Store.class));
}
