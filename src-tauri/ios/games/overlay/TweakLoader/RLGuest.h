// What RecompLauncher's parts in a running game share: RLGuest.m (the way back, the time played),
// RLPads.m (the controller) and RLMenu.m (the menu it opens).
@import UIKit;
@import GameController;

// Where the game is told it is, the way iOS tells an app. Paused is what Control Center does to it:
// most games stop there, and stop listening to the controller. Leaving is what the Home button does,
// and a game saves then.
typedef NS_ENUM(NSInteger, RLWhere) { RLPlaying, RLPaused, RLLeaving };

@interface RLGuest : NSObject
// What the launcher left for this game as it started it (RLGames.m launch).
@property (class, nonatomic, readonly) NSDictionary *launch;
// Seconds played since it started. 0 while the game isn't on the screen.
@property (class, nonatomic, readonly) double playing;
@property (class, nonatomic, readonly) UIWindow *window;
// The launcher's own files, while NSBundle.mainBundle is the game.
@property (class, nonatomic, readonly) NSBundle *launcher;
+ (void)tellGame:(RLWhere)where;
// A short message at the top of the game, and taking away whatever is there.
+ (void)say:(NSString *)text;
+ (void)unsay;
+ (void)goBack;
+ (void)keepLink:(NSURL *)url;
// Back to the launcher from the menu: the game gets to save first.
+ (void)quit;
@end

// Reads the controllers beside the game, which goes on reading them its own way.
@interface RLPads : NSObject
@property (class, nonatomic, readonly) BOOL any;
+ (void)watch;
// The game feels nothing of the controllers while the menu has them. Given back once every button
// is up, so the press that closed the menu doesn't reach the game either.
+ (void)take;
+ (void)giveBack;
@end

@interface RLMenu : NSObject
@property (class, nonatomic, readonly) BOOL open;
// A controller is there: what the menu needs is got ready.
+ (void)readyFor:(GCController *)pad;
+ (void)openFor:(GCController *)pad;
+ (void)close;
// The game is leaving the screen: nothing to animate or to tell it.
+ (void)drop;
+ (void)move:(NSInteger)by;
+ (void)pick;
+ (void)shoot;
@end
