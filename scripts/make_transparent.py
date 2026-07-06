import sys
from PIL import Image
from collections import deque

def main():
    if len(sys.argv) < 3:
        print("Usage: python3 make_transparent.py input.png output.png")
        sys.exit(1)
        
    infile = sys.argv[1]
    outfile = sys.argv[2]
    
    img = Image.open(infile).convert("RGBA")
    width, height = img.size
    pixels = img.load()
    
    # Track visited pixels for flood fill
    visited = set()
    bg_pixels = set()
    queue = deque()
    
    # Threshold for considering a pixel as "black background"
    # Generated images have very dark background, usually RGB < 30
    threshold = 30
    
    # Add all edge pixels as seed points for the flood fill
    for x in range(width):
        queue.append((x, 0))
        queue.append((x, height - 1))
    for y in range(1, height - 1):
        queue.append((0, y))
        queue.append((width - 1, y))
        
    # Perform flood fill to detect connected background black pixels
    while queue:
        x, y = queue.popleft()
        if (x, y) in visited:
            continue
        visited.add((x, y))
        
        r, g, b, a = pixels[x, y]
        # Check if the pixel is dark enough to be considered background
        if r < threshold and g < threshold and b < threshold:
            bg_pixels.add((x, y))
            # Check neighbors
            for dx, dy in [(-1, 0), (1, 0), (0, -1), (0, 1)]:
                nx, ny = x + dx, y + dy
                if 0 <= nx < width and 0 <= ny < height:
                    queue.append((nx, ny))
                    
    # Create the transparent image
    for y in range(height):
        for x in range(width):
            if (x, y) in bg_pixels:
                pixels[x, y] = (0, 0, 0, 0) # fully transparent
                
    img.save(outfile, "PNG")
    print(f"Flood-fill processed {infile} -> {outfile} (transparent pixels: {len(bg_pixels)})")

if __name__ == "__main__":
    main()
