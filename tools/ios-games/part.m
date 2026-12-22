// A library inside a test game, found the way games find theirs (@rpath, in the game's Frameworks).
#import <Foundation/Foundation.h>
@interface GuestPart : NSObject
@end
@implementation GuestPart
@end
NSString *part_says(void) { return [NSBundle bundleForClass:GuestPart.class].bundlePath.lastPathComponent; }
